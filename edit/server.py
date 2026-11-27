"""Local edit mode for this site.

    python edit/server.py            # then open http://127.0.0.1:8766/
    python edit/server.py --port 8770

Serves the site on 127.0.0.1 only. Every HTML page gets edit/edit.js and an id on each text element
(headings, paragraphs, list items, table cells, captions, summaries; not the section nav): the "编辑"
button makes them editable in place and "保存" writes the changed elements back into the page's HTML
file. Nothing is committed or pushed. Video requests get HTTP Range answers, so seeking works
(python's plain http.server always starts a video from 0).
"""
import argparse
import hashlib
import html.parser
import http.server
import json
import os
import re
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDITABLE = {"h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "td", "th", "dt", "dd", "figcaption", "summary",
            "caption", "blockquote"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
        "param"}
SKIP_INSIDE = {"nav", "head", "script", "style", "template", "svg", "canvas"}
# an element whose inner source holds one of these stays read-only (page scripts fill or redraw them)
NOT_INNER = ("<script", "<canvas", "<video", "<iframe")


class Conflict(Exception):
    pass


class _Elements(html.parser.HTMLParser):
    """The editable elements of a page in document order: where each start tag and its inner HTML are."""

    def __init__(self, text):
        super().__init__(convert_charrefs=False)
        self.line_starts = [0] + [m.end() for m in re.finditer("\n", text)]
        self.stack = []
        self.found = []
        self.feed(text)
        self.close()
        self.elements = [e for e in self.found
                         if e["inner_end"] is not None
                         and not any(s in text[e["open_end"]:e["inner_end"]].lower() for s in NOT_INNER)]

    def _offset(self):
        line, col = self.getpos()
        return self.line_starts[line - 1] + col

    def handle_starttag(self, tag, attrs):
        if tag in VOID:
            return
        index = None
        if (tag in EDITABLE and not any(t in SKIP_INSIDE for t, _ in self.stack)
                and not any(k == "data-noedit" for k, _ in attrs)):
            start = self._offset()
            index = len(self.found)
            self.found.append({"tag": tag, "start": start,
                               "open_end": start + len(self.get_starttag_text()), "inner_end": None})
        self.stack.append((tag, index))

    def handle_endtag(self, tag):
        if not any(t == tag for t, _ in self.stack):
            return
        pos = self._offset()
        while self.stack:
            t, index = self.stack.pop()
            if t == tag:
                if index is not None:
                    self.found[index]["inner_end"] = pos
                break


def editable_elements(text):
    return _Elements(text).elements


def file_hash(raw):
    return hashlib.sha1(raw).hexdigest()


def annotate(text, url_path, digest):
    """The page as served: data-edit-id on each editable element, the edit script before </body>."""
    out, last = [], 0
    for i, e in enumerate(editable_elements(text)):
        close = e["open_end"] - (2 if text[e["open_end"] - 2:e["open_end"]] == "/>" else 1)
        out.append(text[last:close])
        out.append(' data-edit-id="%d"' % i)
        last = close
    out.append(text[last:])
    page = "".join(out)
    config = json.dumps({"path": url_path, "hash": digest}, ensure_ascii=False)
    tag = ('<script>window.__EDIT__ = %s;</script>\n<script src="/edit/edit.js"></script>\n'
           % config.replace("</", "<\\/"))
    body = page.lower().rfind("</body>")
    return page + tag if body < 0 else page[:body] + tag + page[body:]


def apply_edits(local, digest, edits):
    """Writes the new inner HTML of the edited elements; returns (new hash, whether the ids shifted)."""
    raw = open(local, "rb").read()
    if file_hash(raw) != digest:
        raise Conflict("页面文件在别处被改过（比如 git 或其他编辑），请复制你的改动后刷新")
    text = raw.decode("utf-8")
    elements = editable_elements(text)
    crlf = "\r\n" in text
    spans = []
    for edit in edits:
        i = int(edit["id"])
        if not 0 <= i < len(elements):
            raise Conflict("找不到第 %d 个元素，请刷新" % i)
        new = edit["html"].replace("\r\n", "\n")
        if crlf:
            new = new.replace("\n", "\r\n")
        spans.append((elements[i]["open_end"], elements[i]["inner_end"], new))
    spans.sort()
    for (a0, a1, _), (b0, _, _) in zip(spans, spans[1:]):
        if b0 < a1:
            raise Conflict("改动的元素互相嵌套，请刷新")
    for start, end, new in reversed(spans):
        text = text[:start] + new + text[end:]
    data = text.encode("utf-8")
    with open(local, "wb") as f:
        f.write(data)
    return file_hash(data), len(editable_elements(text)) != len(elements)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def _local(self, url_path):
        local = os.path.realpath(self.translate_path(url_path))
        if os.path.isdir(local):
            local = os.path.join(local, "index.html")
        inside = os.path.commonpath([os.path.realpath(ROOT), local]) == os.path.realpath(ROOT)
        return local if inside else None

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        local = self._local(url.path)
        try:
            if local and local.endswith(".html") and os.path.isfile(local):
                return self._send_page(local, url.path if not url.path.endswith("/") else url.path + "index.html")
            if local and "Range" in self.headers and os.path.isfile(local):
                return self._send_range(local)
            return super().do_GET()
        except (ConnectionError, OSError):
            pass  # the browser dropped a request (videos do that while seeking)

    def _send_page(self, local, url_path):
        raw = open(local, "rb").read()
        data = annotate(raw.decode("utf-8"), url_path, file_hash(raw)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_range(self, local):
        size = os.path.getsize(local)
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers["Range"].strip())
        if not m or m.groups() == ("", ""):
            return super().do_GET()
        first, last = m.groups()
        if first == "":
            start, end = max(0, size - int(last)), size - 1
        else:
            start, end = int(first), min(int(last), size - 1) if last else size - 1
        if start > end:
            self.send_response(416)
            self.send_header("Content-Range", "bytes */%d" % size)
            self.end_headers()
            return
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(local))
        self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        with open(local, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 20, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def do_POST(self):
        if urllib.parse.urlsplit(self.path).path != "/edit/save":
            return self.send_error(404)
        origin = self.headers.get("Origin", "")
        if urllib.parse.urlsplit(origin).netloc != self.headers.get("Host"):
            return self._json(403, {"error": "只接受本页面发来的保存"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            local = self._local(urllib.parse.urlsplit(body["path"]).path)
            if not (local and local.endswith(".html") and os.path.isfile(local)):
                return self._json(404, {"error": "不是这个网站的 HTML 页面"})
            digest, shifted = apply_edits(local, body["hash"], body["edits"])
        except Conflict as e:
            return self._json(409, {"error": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            return self._json(400, {"error": "请求格式不对：%s" % e})
        self.log_message("saved %d element(s) to %s", len(body["edits"]), os.path.relpath(local, ROOT))
        self._json(200, {"hash": digest, "reload": shifted, "file": os.path.relpath(local, ROOT)})

    def _json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    global ROOT
    parser =argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--root", default=ROOT, help="the site folder (default: this repository)")
    args = parser.parse_args()
    ROOT =os.path.abspath(args.root)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("edit mode: http://127.0.0.1:%d/  (site %s; Ctrl+C stops)" % (args.port, ROOT), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
