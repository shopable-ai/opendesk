#!/usr/bin/env python3
import argparse
import html
import json
import mimetypes
import os
import re
import sys
from pathlib import Path
from urllib.parse import urljoin, urlparse
from urllib.request import build_opener, ProxyHandler, Request

USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123 Safari/537.36"
LOCAL_ASSET_RE = re.compile(r"(?:href|src)=['\"](/WeChatWeb/[^'\"]+)['\"]")
CSS_URL_RE = re.compile(r"url\(([^)]+)\)")
REMOTE_V2EX_RE = re.compile(r"https://cdn\.v2ex\.com/[^\s\"'<>]+")
LOCAL_WECHAT_ASSET_RE = re.compile(r"/WeChatWeb/assets/[^\s\"'<>]+")


def strip_quotes(s: str) -> str:
    return s.strip().strip('"').strip("'")


def ensure_parent(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)


def fetch(opener, url: str):
    req = Request(url, headers={"User-Agent": USER_AGENT})
    with opener.open(req, timeout=30) as resp:
        data = resp.read()
        ctype = resp.headers.get_content_type() or "application/octet-stream"
        final_url = resp.geturl()
    return data, ctype, final_url


def save_bytes(path: Path, data: bytes):
    ensure_parent(path)
    path.write_bytes(data)


def rel_from_url_path(parsed, prefix=""):
    raw_path = parsed.path.lstrip("/")
    rel = Path(prefix) / parsed.netloc / raw_path if prefix else Path(raw_path)
    return rel


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="https://rookiemasterrr.github.io/WeChatWeb/")
    ap.add_argument("--proxy", required=True)
    ap.add_argument("--output-root", required=True)
    args = ap.parse_args()

    output_root = Path(args.output_root).resolve()
    site_root = output_root / "source_site" / "site_root"
    wechat_root = site_root / "WeChatWeb"
    manifest_path = output_root / "source_site" / "source_manifest.json"
    output_root.mkdir(parents=True, exist_ok=True)
    wechat_root.mkdir(parents=True, exist_ok=True)

    opener = build_opener(ProxyHandler({"http": args.proxy, "https": args.proxy}))

    manifest = {
        "baseUrl": args.base_url,
        "proxy": args.proxy,
        "downloaded": [],
        "rewrites": {},
        "notes": [],
    }

    html_bytes, html_type, _ = fetch(opener, args.base_url)
    html_text = html_bytes.decode("utf-8")
    save_bytes(wechat_root / "index.html", html_bytes)
    manifest["downloaded"].append({"url": args.base_url, "path": str((wechat_root / "index.html").relative_to(output_root)), "contentType": html_type})

    local_assets = set()
    for match in LOCAL_ASSET_RE.findall(html_text):
        local_assets.add(match)

    # Download HTML-discovered assets.
    downloaded_text = {}
    for asset in sorted(local_assets):
        asset_url = urljoin(args.base_url, asset)
        data, ctype, _ = fetch(opener, asset_url)
        parsed_asset = urlparse(asset)
        rel = Path(parsed_asset.path.lstrip("/"))
        path = site_root / rel
        save_bytes(path, data)
        manifest["downloaded"].append({"url": asset_url, "path": str(path.relative_to(output_root)), "contentType": ctype})
        if ctype.startswith("text/") or path.suffix in {".js", ".css", ".html"}:
            downloaded_text[str(rel)] = data.decode("utf-8", errors="replace")

    # CSS may include additional local assets like fonts.
    for rel_str, text in list(downloaded_text.items()):
        if not rel_str.endswith(".css"):
            continue
        for raw in CSS_URL_RE.findall(text):
            item = strip_quotes(raw)
            if item.startswith("data:") or item.startswith("#"):
                continue
            if item.startswith("/WeChatWeb/"):
                local_assets.add(item)

    # JS may include local asset urls as string literals.
    js_rels = [k for k in downloaded_text if k.endswith(".js")]
    for js_rel in js_rels:
        text = downloaded_text[js_rel]
        for asset in LOCAL_WECHAT_ASSET_RE.findall(text):
            local_assets.add(asset)

    # Download any newly found local assets.
    already = {d["path"] for d in manifest["downloaded"]}
    for asset in sorted(local_assets):
        parsed_asset = urlparse(asset)
        rel = Path(parsed_asset.path.lstrip("/"))
        path = site_root / rel
        if str(path.relative_to(output_root)) in already:
            continue
        asset_url = urljoin(args.base_url, asset)
        data, ctype, _ = fetch(opener, asset_url)
        save_bytes(path, data)
        manifest["downloaded"].append({"url": asset_url, "path": str(path.relative_to(output_root)), "contentType": ctype})
        already.add(str(path.relative_to(output_root)))
        if ctype.startswith("text/") or path.suffix in {".js", ".css", ".html"}:
            downloaded_text[str(rel)] = data.decode("utf-8", errors="replace")

    # Patch remote avatar urls inside JS bundles to local mirrored copies.
    for js_rel in js_rels:
        js_path = site_root / js_rel
        js_text = js_path.read_text(encoding="utf-8")
        found = sorted(set(REMOTE_V2EX_RE.findall(js_text)))
        for original in found:
            canonical = html.unescape(original)
            parsed = urlparse(canonical)
            data, ctype, _ = fetch(opener, canonical)
            rel = rel_from_url_path(parsed, prefix="__mirror__")
            if not Path(parsed.path).suffix:
                ext = mimetypes.guess_extension(ctype) or ".img"
                rel = Path(str(rel) + ext)
            path = site_root / rel
            save_bytes(path, data)
            local_url = "/" + rel.as_posix()
            js_text = js_text.replace(original, local_url)
            manifest["downloaded"].append({"url": canonical, "path": str(path.relative_to(output_root)), "contentType": ctype})
            manifest["rewrites"][original] = local_url
        js_path.write_text(js_text, encoding="utf-8")

    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "baseUrl": args.base_url,
        "proxy": args.proxy,
        "siteRoot": str(site_root),
        "manifestPath": str(manifest_path),
        "downloadCount": len(manifest["downloaded"]),
        "rewriteCount": len(manifest["rewrites"]),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"fetch_wechatweb_demo_proxy failed: {exc}", file=sys.stderr)
        raise
