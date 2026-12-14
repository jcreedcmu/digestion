#!/usr/bin/env python3
"""Local static server for web/, sending Cache-Control: max-age=600 like GitHub Pages.

Usage: python3 serve.py [port]   (default 8000)
"""
import functools
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=600")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
    print(f"serving {root} on http://localhost:{port}/")
    http.server.ThreadingHTTPServer(("", port), functools.partial(Handler, directory=root)).serve_forever()
