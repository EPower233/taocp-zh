"""Verify built VitePress dist/ HTML pages, internal links, fragments, images, and SVG hygiene."""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree

RASTER_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".avif"}
RASTER_DATA = re.compile(r"data:image/(?:png|jpe?g|webp|gif|bmp|tiff?|avif)(?:[;,])", re.I)
VECTOR_CONTENT = {"circle", "ellipse", "line", "path", "polygon", "polyline", "rect", "text", "use"}
VECTOR_DEFINITIONS = {"defs", "clipPath", "mask", "pattern", "symbol", "marker"}
HEADING = re.compile(r"h([1-6])$")


def dist_candidates(route: str) -> tuple[str, ...]:
    rel = route.lstrip("/")
    if not rel or rel.endswith("/"):
        return (rel + "index.html",)
    return (rel, rel + ".html", rel + "/index.html")


class Page(HTMLParser):
    def __init__(self, file: Path) -> None:
        super().__init__()
        self.ids: Counter[str] = Counter()
        self.urls: list[tuple[str, str]] = []
        self.svg_images: list[str] = []
        self.feed(file.read_text(encoding="utf-8"))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if identifier := attr_map.get("id"):
            self.ids[identifier] += 1
        if tag == "image":
            self.svg_images.append(attr_map.get("href") or attr_map.get("xlink:href") or "<image>")
        for key in ("href", "src"):
            val = attr_map.get(key)
            if val:
                self.urls.append((tag, val))


def required_text(record: dict, key: str) -> str:
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Missing or empty {key!r}.")
    return value


def records_by_id(rows: list[dict]) -> dict[str, dict]:
    if not isinstance(rows, list):
        raise ValueError("Source figures and dispositions must be lists.")
    records = {}
    for row in rows:
        key = required_text(row, "id")
        if key in records:
            raise ValueError(f"Duplicate figure ID {key!r}.")
        records[key] = row
    return records


def local_asset(record: dict) -> str:
    asset = required_text(record, "asset")
    path = PurePosixPath(asset)
    if path.is_absolute() or path.as_posix() != asset or ".." in path.parts or any(c in asset for c in "\\:#?"):
        raise ValueError(f"Use a dist-relative asset path, received {asset!r}.")
    return asset


def has_vector_content(svg) -> bool:
    # Definition-only drawings require a visible <use> or other drawable node.
    for node in svg:
        if not isinstance(node.tag, str):
            continue
        tag = node.tag.rsplit("}", 1)[-1]
        if tag in VECTOR_DEFINITIONS:
            continue
        if tag in VECTOR_CONTENT or has_vector_content(node):
            return True
    return False


@lru_cache(maxsize=32)
def _article_id_map(article) -> dict[str, list]:
    mapping: dict[str, list] = {}
    for el in article.iter():
        eid = el.get("id")
        if eid:
            mapping.setdefault(eid, []).append(el)
    return mapping


def figure_nodes(article, fragment: str):
    targets = _article_id_map(article).get(fragment, [])
    if len(targets) != 1:
        raise ValueError("Expected one target ID in the rendered article.")
    target = targets[0]
    heading = HEADING.fullmatch(target.tag)
    yield from target.iter()
    if heading:
        for sibling in target.itersiblings():
            sibling_heading = HEADING.fullmatch(sibling.tag) if isinstance(sibling.tag, str) else None
            if sibling_heading and sibling_heading[1] <= heading[1]:
                break
            yield from sibling.iter()


def verify_figure_manifest(manifest_path, dist, base, pages, rasters, svg_with_bitmap, issues) -> set[str]:
    """Validate declared source coverage and the actual representation near each target."""
    try:
        from lxml import html
    except ImportError as error:
        raise ValueError("Install lxml to verify a figure manifest.") from error

    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    policy = manifest.get("policy")
    if manifest.get("version") != 1 or policy not in {"svg-only", "explicit-raster"}:
        raise ValueError("Expected a version 1 figure manifest with policy svg-only or explicit-raster.")
    required_text(manifest, "source_inventory_evidence")
    source = records_by_id(manifest["source_figures"])
    dispositions = records_by_id(manifest["dispositions"])
    if not source or not dispositions:
        raise ValueError("Figure manifest source_figures and dispositions must not be empty (0/0 bypass disallowed).")
    allowed_rasters = set()
    raster_paths = set(rasters)
    bitmap_svgs = set(svg_with_bitmap)

    @lru_cache(maxsize=16)
    def primary_article(page):
        doc = html.parse(str(dist / page), html.HTMLParser(encoding="utf-8")).getroot()
        articles = doc.xpath('//*[contains(concat(" ", normalize-space(@class), " "), " vp-doc ")]')
        if not articles:
            raise ValueError("Missing .vp-doc article.")
        return articles[0]

    for item in manifest.get("approved_site_images", []):
        asset = local_asset(item)
        required_text(item, "reason")
        if policy != "explicit-raster" or asset not in raster_paths:
            issues[("invalid-approved-raster", "-", asset)] += 1
        else:
            allowed_rasters.add(asset)

    for key in sorted(source.keys() - dispositions.keys()):
        issues[("missing-figure-disposition", "-", key)] += 1
    for key in sorted(dispositions.keys() - source.keys()):
        issues[("unknown-figure-id", "-", key)] += 1
    valid = 0
    for key in sorted(source.keys() & dispositions.keys()):
        src = source[key]
        row = dispositions[key]
        route = row.get("route", "-")
        try:
            required_text(src, "document")
            required_text(src, "label")
            if type(src.get("page")) is not int or src["page"] < 1:
                raise ValueError("Source figure needs a one-based physical PDF page.")
            required_text(row, "evidence")
            route = required_text(row, "route")
            if not route.startswith("/") or route.startswith("//") or any(c in route for c in "\\:#?"):
                raise ValueError("Use a project-relative route beginning with / without the deployment base.")
            page = next((name for name in dist_candidates(unquote(route)) if name in pages), None)
            if page is None:
                raise ValueError("Route does not exist in the build.")
            fragment = required_text(row, "fragment")
            nodes = list(figure_nodes(primary_article(page), fragment))
            kind = row.get("kind")
            if kind == "native-table":
                if not any(node.tag == "table" and node.xpath(".//tr[th or td]") for node in nodes):
                    raise ValueError("Missing native table with cells at the target.")
            elif kind == "native-code":
                if not any(node.tag == "code" and node.getparent().tag == "pre" and node.text_content().strip()
                           for node in nodes):
                    raise ValueError("Missing nonempty fenced code at the target.")
            elif kind in {"svg", "raster"}:
                asset = local_asset(row)
                target_url = base + asset
                sources = {
                    unquote(urlsplit(urljoin(base + page, node.get("src"))).path)
                    for node in nodes if node.tag == "img" and node.get("src")
                    and not (urlsplit(node.get("src")).scheme or urlsplit(node.get("src")).netloc)
                }
                if target_url not in sources or not (dist / asset).is_file():
                    raise ValueError(f"Declared asset {asset!r} is missing or not displayed at the target.")
                if kind == "svg":
                    if PurePosixPath(asset).suffix.lower() != ".svg" or asset in bitmap_svgs:
                        raise ValueError("Expected a bitmap-free SVG asset.")
                    svg = ElementTree.parse(dist / asset).getroot()
                    if svg.tag.rsplit("}", 1)[-1] != "svg" or not has_vector_content(svg):
                        raise ValueError("SVG file has no drawing structure.")
                else:
                    required_text(row, "reason")
                    if policy != "explicit-raster" or asset not in raster_paths:
                        raise ValueError("Raster requires explicit-raster policy and this exact built image path.")
                    allowed_rasters.add(asset)
            elif kind == "inline-svg":
                if not any(node.tag == "svg" and not node.xpath("ancestor::mjx-container | .//image")
                           and has_vector_content(node) for node in nodes):
                    raise ValueError("Missing bitmap-free inline SVG drawing at the target.")
            else:
                raise ValueError("Use native-table, native-code, svg, inline-svg or raster.")
        except (ValueError, OSError, ElementTree.ParseError) as error:
            issues[("invalid-figure-disposition", str(route), f"{key}: {error}")] += 1
        else:
            valid += 1
    print(f"Verified figure dispositions: {valid}/{len(source)} (policy: {policy})")
    return allowed_rasters


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path, help="Path to .vitepress/dist")
    parser.add_argument("--base", default="/", help="Configured base path, e.g. '/' or '/my-book/'")
    parser.add_argument("--report", type=Path, help="Optional TSV report output path")
    parser.add_argument("--allow-raster", action="store_true", help="Legacy projects where unrestricted raster was approved")
    parser.add_argument("--figure-manifest", type=Path, help="Verify source-figure coverage and exact rendered representations")
    parser.add_argument(
        "--bilingual-map",
        type=Path,
        default=None,
        help="Optional .vitepress/bilingual-map.json path to verify every paired ZH/EN route exists in dist/",
    )
    args = parser.parse_args()
    if args.figure_manifest and args.allow_raster:
        parser.error("A figure manifest requires per-asset raster policy and cannot use --allow-raster.")

    dist = args.dist.resolve()
    base = args.base
    if not base.startswith("/"):
        base = "/" + base
    if not base.endswith("/"):
        base += "/"

    if not dist.is_dir():
        print(f"ERROR: dist directory not found: {dist}")
        return 1

    pages = {f.relative_to(dist).as_posix(): Page(f) for f in sorted(dist.rglob("*.html"))}
    if "index.html" not in pages:
        print("ERROR: index.html missing in dist")
        return 1

    issues: Counter[tuple[str, str, str]] = Counter()
    totals: Counter[str] = Counter()

    for name, page in pages.items():
        if args.figure_manifest:
            for image in page.svg_images:
                issues[("image-in-inline-svg", name, image[:220])] += 1
        for tag, url in page.urls:
            u = urlsplit(url)
            if args.figure_manifest and tag == "img" and (u.scheme or u.netloc):
                issues[("non-local-image", name, url[:220])] += 1
            if tag == "a" and u.netloc and "qixiaoz.github.io" in u.netloc.lower():
                issues[("hardcoded-upstream-url", name, url[:220])] += 1
            if u.scheme or u.netloc:
                continue
            if tag == "a" and u.path and not u.path.endswith("/") and "." not in PurePosixPath(u.path).name:
                # Extensionless relative link (e.g. ./sec-7-1-1#p-78) 404s on static hosts without cleanUrls
                issues[("extensionless-html-link", name, url[:220])] += 1
            resolved = urlsplit(urljoin(base + name, url))
            route = unquote(resolved.path)
            if not route.startswith(base):
                issues[("outside-base", name, url)] += 1
                continue
            rel = route.removeprefix(base)
            path = next((r for r in dist_candidates(rel) if (dist / r).is_file()), None)
            if path is None:
                issues[("missing-file", name, url)] += 1
            elif path in pages and resolved.fragment:
                matches = pages[path].ids[unquote(resolved.fragment)]
                if matches == 0:
                    issues[("missing-fragment", name, url)] += 1
                elif matches > 1:
                    issues[("ambiguous-fragment", name, url)] += 1
            totals["image" if tag == "img" else "other"] += 1

    # SVG hygiene: check embedded <image> bitmaps and dark-mode prefers-color-scheme
    svg_files = sorted(dist.rglob("*.svg"))
    svg_with_bitmap = []
    svg_no_dark = []
    for svg in svg_files:
        text = svg.read_text(encoding="utf-8", errors="ignore")
        if re.search(r"<(?:\w+:)?image\b", text, re.I) or RASTER_DATA.search(text):
            svg_with_bitmap.append(svg.relative_to(dist).as_posix())
        if "prefers-color-scheme" not in text:
            svg_no_dark.append(svg.relative_to(dist).as_posix())

    rasters = [
        f.relative_to(dist).as_posix()
        for f in sorted(dist.rglob("*"))
        if f.is_file() and f.suffix.lower() in RASTER_EXTS
    ]

    print(f"HTML pages: {len(pages)}, SVG files: {len(svg_files)}, Raster files: {len(rasters)}, Checked refs: {dict(totals)}")
    print(f"SVG with embedded <image>: {len(svg_with_bitmap)}, SVG without prefers-color-scheme: {len(svg_no_dark)}")
    if svg_with_bitmap:
        print("  Embedded bitmap SVGs (first 5):", svg_with_bitmap[:5])
    if svg_no_dark:
        print("  No dark-mode SVGs (first 5):", svg_no_dark[:5])
    if rasters and not args.allow_raster:
        print("  Raster files in dist (first 5):", rasters[:5])

    if args.figure_manifest:
        try:
            allowed = verify_figure_manifest(args.figure_manifest, dist, base, pages, rasters, svg_with_bitmap, issues)
        except (ValueError, OSError, KeyError, TypeError, AttributeError) as error:
            parser.exit(2, f"ERROR: Invalid figure manifest: {error}\n")
        for path in sorted(set(rasters) - allowed):
            issues[("unapproved-raster", "-", path)] += 1
        for path in svg_with_bitmap:
            issues[("bitmap-in-svg", "-", path)] += 1

    if args.bilingual_map:
        if not args.bilingual_map.is_file():
            issues[("missing-bilingual-map", "-", str(args.bilingual_map))] += 1
        else:
            bmap = json.loads(args.bilingual_map.read_text(encoding="utf-8-sig"))
            paired_routes = set()
            for key in ("zhToEn", "enToZh", "zh_to_en", "en_to_zh"):
                for source, target in bmap.get(key, {}).items():
                    paired_routes.update((source, target))
            for pair in bmap.get("pairs", []):
                paired_routes.update((pair.get("zh_route"), pair.get("en_route")))
            paired_routes.discard(None)
            if not paired_routes:
                issues[("empty-bilingual-map", "-", str(args.bilingual_map))] += 1
            for route in sorted(paired_routes):
                candidates = dist_candidates(route) + dist_candidates(unquote(route))
                if not any(candidate in pages for candidate in candidates):
                    issues[("missing-bilingual-route", "-", route)] += 1
            print(f"Checked bilingual routes: {len(paired_routes)}")

    by_kind = Counter(kind for kind, _, _ in issues)
    print("Link/Fragment/Asset issues:", dict(by_kind))
    for kind in sorted(by_kind):
        samples = [(name, url) for k, name, url in issues if k == kind][:5]
        print(f"  {kind}: {samples}")

    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        lines = ["类别\tHTML 页面\t链接\t次数\n"] + [
            f"{kind}\t{name}\t{url}\t{count}\n" for (kind, name, url), count in sorted(issues.items())
        ]
        args.report.write_text("".join(lines), encoding="utf-8-sig")

    has_error = bool(issues or (not (args.figure_manifest or args.allow_raster) and (svg_with_bitmap or rasters)))
    return 1 if has_error else 0


if __name__ == "__main__":
    sys.exit(main())
