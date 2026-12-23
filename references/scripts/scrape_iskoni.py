#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Scrape the three Iskoni (iskoni.ru) bungalow/country-house project pages:
  - Бегония  /catalog/doma-iz-brusa/begoniya/
  - Акация   /catalog/doma-iz-brusa/akatsiya/
  - Юнко     /catalog/doma-iz-brusa/yunko/

The script:
  1. Downloads and caches raw HTML in references/raw/
  2. Parses specs, prices, descriptions, complectation lists, calculator options,
     gallery renders, facade elevations and floor-plan images
  3. Downloads all project images into references/houses/<slug>/
  4. Enriches each project with its catalog-card data
  5. Writes references/houses/projects.json

Usage: python3 references/scripts/scrape_iskoni.py [--refresh]
"""

import argparse
import html
import json
import re
import sys
import time
from pathlib import Path

import requests

try:
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None

BASE_URL = "https://iskoni.ru"
CATALOG_URL = BASE_URL + "/catalog/doma-iz-brusa/"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

ROOT = Path(__file__).resolve().parents[1]          # .../references
RAW_DIR = ROOT / "raw"
HOUSES_DIR = ROOT / "houses"

# Room-by-room labels transcribed manually from the floor-plan images
# (the HTML itself contains no explication). Values are exactly as printed on the plans.
FLOOR_PLAN_TRANSCRIPTS = {
    "begoniya": [
        {
            "file": "houses/begoniya/plan_01.jpg",
            "floor": "1 этаж",
            "plan_dimensions_text": "10 860 x 7 790 мм (на чертеже); в карточке: 7,790*10,860",
            "rooms": [
                {"name": "Крыльцо (верхнее)", "area_m2": 6.19},
                {"name": "Кухня-столовая", "area_m2": 12.16},
                {"name": "Гостиная", "area_m2": 38.22},
                {"name": "Спальня (левая)", "area_m2": 12.12},
                {"name": "Спальня (правая)", "area_m2": 12.12},
                {"name": "Холл", "area_m2": 5.45},
                {"name": "Тамбур", "area_m2": 3.28},
                {"name": "С/у", "area_m2": 3.28},
                {"name": "Крыльцо (нижнее)", "area_m2": 6.19},
            ],
            "note": (
                "На плане у «Гостиной» напечатано 38,22 м², из-за чего сумма помещений без крылец "
                "составляет 86,63 м² и не сходится с заявленной общей площадью 76 м². "
                "Если это опечатка и гостиная 28,22 м², сумма без крылец = 76,63 м²."
            ),
        }
    ],
    "akatsiya": [
        {
            "file": "houses/akatsiya/plan_01.jpg",
            "floor": "1 этаж",
            "plan_dimensions_text": "9,8 м (основной объём) + 2,35 м (терраса); глубина 6,8 м + 2,35 м (терраса)",
            "rooms": [
                {"name": "Терраса", "area_m2": 20.6, "outdoor": True},
                {"name": "Спальня", "area_m2": 13.7},
                {"name": "С/У", "area_m2": 3.0},
                {"name": "Кухня", "area_m2": 8.9},
                {"name": "Гостиная", "area_m2": 21.1},
                {"name": "Тамбур", "area_m2": 4.3},
                {"name": "Поджия (так напечатано на плане; вероятно, «Лоджия»)", "area_m2": 4.5, "outdoor": True},
                {"name": "Крыльцо", "area_m2": 4.5, "outdoor": True},
            ],
        },
        {
            "file": "houses/akatsiya/plan_02.jpg",
            "floor": "2 этаж",
            "plan_dimensions_text": "9,8 м; 5,3 м + 1,5 м (зона второго света)",
            "rooms": [
                {"name": "Спальня (левая)", "area_m2": 13.7},
                {"name": "С/У", "area_m2": 5.1},
                {"name": "Холл", "area_m2": 5.9},
                {"name": "Спальня (правая)", "area_m2": 13.7},
                {"name": "Второй свет", "area_m2": None},
            ],
            "note": "Сумма всех подписанных площадей на двух планах (включая террасу, «Поджию» и крыльцо) = 119,0 м², что совпадает с заявленной общей площадью 119 м².",
        },
    ],
    "yunko": [
        {
            "file": "houses/yunko/plan_01.jpg",
            "floor": "1 этаж",
            "plan_dimensions_text": "9,67 м (основной объём) + 2,94 м (терраса); глубина 11,38 м",
            "rooms": [
                {"name": "Крыльцо (верхнее)", "area_m2": 4.3, "outdoor": True},
                {"name": "Парная", "area_m2": 7.5},
                {"name": "Моечная", "area_m2": 8.4},
                {"name": "Спальня", "area_m2": 12.0},
                {"name": "С/У", "area_m2": 6.0},
                {"name": "Котельная", "area_m2": 6.0},
                {"name": "Тамбур", "area_m2": 4.1},
                {"name": "Крыльцо (нижнее)", "area_m2": 3.6, "outdoor": True},
                {"name": "Холл", "area_m2": 12.7},
                {"name": "Гостиная", "area_m2": 16.7},
                {"name": "Кухня-столовая (на плане подписана только площадь)", "area_m2": 17.5},
                {"name": "Терраса", "area_m2": 13.0, "outdoor": True},
            ],
        },
        {
            "file": "houses/yunko/plan_02.jpg",
            "floor": "2 этаж",
            "plan_dimensions_text": "9,67 x 8,66 м",
            "rooms": [
                {"name": "Спальня (левая)", "area_m2": 12.0},
                {"name": "Спальня (правая)", "area_m2": 15.8},
                {"name": "С/У", "area_m2": 6.0},
                {"name": "Холл", "area_m2": 7.0},
                {"name": "Гардероб", "area_m2": 6.0},
                {"name": "Спальня (нижняя правая)", "area_m2": 21.1},
            ],
            "note": "Сумма всех подписанных площадей на двух планах (включая террасу и два крыльца) = 179,7 ≈ 180 м², что совпадает с заявленной общей площадью 180 м².",
        },
    ],
}

PROJECTS = [
    {
        "slug": "begoniya",
        "name": "Бегония",
        "url": BASE_URL + "/catalog/doma-iz-brusa/begoniya/",
        # Verified by inspecting the gallery order on the page:
        # all gallery images are 16:9 renders except the trailing four
        # facade elevations on a white background.
        "facade_count": 4,
    },
    {
        "slug": "akatsiya",
        "name": "Акация",
        "url": BASE_URL + "/catalog/doma-iz-brusa/akatsiya/",
        "facade_count": 4,
    },
    {
        "slug": "yunko",
        "name": "Юнко",
        "url": BASE_URL + "/catalog/doma-iz-brusa/yunko/",
        "facade_count": 4,
    },
]


def make_session():
    s = requests.Session()
    s.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8"})
    return s


def fetch(session, url, cache_path, refresh=False):
    """Fetch URL with on-disk HTML cache. Never tries to bypass any challenge."""
    if cache_path.exists() and not refresh:
        return cache_path.read_text(encoding="utf-8")
    resp = session.get(url, timeout=45)
    resp.raise_for_status()
    resp.encoding = resp.apparent_encoding or "utf-8"
    text = resp.text
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(text, encoding="utf-8")
    return text


def clean_text(value):
    value = re.sub(r"<br\s*/?>", "\n", value, flags=re.I)
    value = re.sub(r"<[^>]+>", "", value)
    value = html.unescape(value)
    value = value.replace("\xa0", " ")
    return re.sub(r"[ \t\r\f\v]+", " ", value).strip()


def squeeze(value):
    return re.sub(r"\s+", " ", clean_text(value)).strip()


def parse_int_rub(price_text):
    digits = re.sub(r"[^\d]", "", price_text or "")
    return int(digits) if digits else None


def extract_options(html_text):
    """Extract the product info rows (option-name / option-value)."""
    options = []
    for m in re.finditer(
        r'<div class="option-item">\s*<div class="d-flex">\s*'
        r'<div class="option-name">\s*(.*?)\s*</div>\s*'
        r'<div class="option-value">\s*(.*?)\s*</div>',
        html_text,
        re.S,
    ):
        label = squeeze(m.group(1)).rstrip(":")
        raw_value = squeeze(m.group(2))
        options.append({"label": label, "value": raw_value})
    return options


def extract_equipment(html_text):
    equipment = []
    for m in re.finditer(
        r'<div class="eq-item">.*?<div class="eq-title">\s*(.*?)\s*</div>.*?'
        r'<div class="eq-body">\s*<ul>(.*?)</ul>',
        html_text,
        re.S,
    ):
        title = squeeze(m.group(1))
        items = [squeeze(li) for li in re.findall(r"<li>(.*?)</li>", m.group(2), re.S)]
        equipment.append({"title": title, "items": [i for i in items if i]})
    return equipment


def extract_calculator(html_text):
    """Extract the project-page quote calculator form fields."""
    form_match = re.search(r'<form[^>]+id="calculate"[^>]*>(.*?)</form>', html_text, re.S)
    form_html = form_match.group(1) if form_match else html_text

    materials = []
    for m in re.finditer(
        r'<input type="radio"([^>]*)name="material"([^>]*)>\s*'
        r'<label[^>]*for="([^"]+)"[^>]*>(.*?)</label>',
        form_html,
        re.S,
    ):
        attrs = m.group(1) + m.group(2)
        value_m = re.search(r'value="([^"]*)"', attrs)
        checked = "checked" in attrs
        label_html = m.group(4)
        label_text = squeeze(label_html)
        img_m = re.search(r'<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"', label_html)
        materials.append(
            {
                "id": m.group(3),
                "value": html.unescape(value_m.group(1)) if value_m else None,
                "label": label_text,
                "checked_by_default": checked,
                "image": (BASE_URL + img_m.group(1)) if img_m else None,
            }
        )

    selects = {}
    for m in re.finditer(r'<select[^>]+name="([^"]+)"[^>]*>(.*?)</select>', form_html, re.S):
        name = m.group(1)
        opts = []
        for om in re.finditer(r'<option([^>]*)>(.*?)</option>', m.group(2), re.S):
            attrs, text = om.group(1), squeeze(om.group(2))
            val_m = re.search(r'value="([^"]*)"', attrs)
            opts.append(
                {
                    "value": html.unescape(val_m.group(1)) if val_m else None,
                    "label": text,
                    "selected_by_default": "selected" in attrs,
                }
            )
        if opts:
            selects[name] = opts

    return {
        "materials": materials,
        "storey_options": selects.get("ehtazhnost", []),
        "roof_options": selects.get("tip-krovli", []),
        "foundation_options": selects.get("tip-fundamenta", []),
        "notes": (
            "This is a lead-generation quote form, not a live price calculator. "
            "All radios/selects only change the POST payload sent to /post.php; "
            "none of them update any price on the page."
        ),
    }


def extract_gallery(html_text):
    """Return ordered gallery image hrefs (data-fancybox='gallery')."""
    urls = []
    for m in re.finditer(
        r'<a href="(/upload/iblock/[^"]+)" data-fancybox="gallery">\s*<img\s+alt="([^"]*)"',
        html_text,
        re.S,
    ):
        if m.group(1) not in urls:
            urls.append(m.group(1))
    return urls


def extract_plans(html_text):
    """Return ordered floor-plan hrefs (data-fancybox='plan')."""
    k = html_text.find("Планировка")
    end = html_text.find("В комплектацию дома входит", k) if k != -1 else -1
    segment = html_text[k:end] if k != -1 and end != -1 else html_text
    urls = []
    for m in re.finditer(r'<a href="(/upload/iblock/[^"]+)" data-fancybox="plan"', segment):
        if m.group(1) not in urls:
            urls.append(m.group(1))
    return urls


def download_image(session, rel_url, dest, refresh=False, retries=2):
    """Download an image from iskoni.ru to dest. Returns (width, height, bytes)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    url = BASE_URL + rel_url
    if dest.exists() and not refresh and dest.stat().st_size > 0:
        data = dest.read_bytes()
    else:
        last_err = None
        data = None
        for attempt in range(retries + 1):
            try:
                resp = session.get(url, timeout=60)
                resp.raise_for_status()
                data = resp.content
                break
            except Exception as exc:  # pragma: no cover
                last_err = exc
                time.sleep(1.5 * (attempt + 1))
        if data is None:
            raise RuntimeError(f"Failed to download {url}: {last_err}")
        dest.write_bytes(data)

    width = height = None
    if Image is not None:
        try:
            with Image.open(dest) as im:
                width, height = im.size
        except Exception:
            pass
    return width, height, len(data)


def build_asset_mapping(session, slug, gallery_urls, plan_urls, facade_count, refresh=False):
    house_dir = HOUSES_DIR / slug
    assets = []
    exterior_urls = gallery_urls[:-facade_count] if facade_count else gallery_urls
    facade_urls = gallery_urls[-facade_count:] if facade_count else []

    def add_group(group, urls, prefix):
        for idx, rel_url in enumerate(urls, 1):
            ext = Path(rel_url).suffix.lower() or ".jpg"
            filename = f"{prefix}_{idx:02d}{ext}"
            dest = house_dir / filename
            width, height, size = download_image(session, rel_url, dest, refresh=refresh)
            assets.append(
                {
                    "group": group,
                    "local_filename": filename,
                    "local_path": f"houses/{slug}/{filename}",
                    "original_url": BASE_URL + rel_url,
                    "original_path": rel_url,
                    "alt": "",
                    "caption": None,
                    "width": width,
                    "height": height,
                    "bytes": size,
                    "source_order": idx,
                }
            )

    add_group("exterior_render", exterior_urls, "exterior")
    add_group("facade_elevation", facade_urls, "facade")
    add_group("floor_plan", plan_urls, "plan")
    return assets


def parse_project(html_text, meta, session, refresh=False):
    title_m = re.search(r"<title>(.*?)</title>", html_text, re.S)
    page_title = squeeze(title_m.group(1)) if title_m else None

    h1_m = re.search(r"<h1[^>]*>(.*?)</h1>", html_text, re.S)
    h1 = squeeze(h1_m.group(1)) if h1_m else meta["name"]

    badges = [squeeze(x) for x in re.findall(r'<div class="product__badge">(.*?)</div>', html_text, re.S)]
    options = extract_options(html_text)

    # Main product description paragraphs
    desc_paras = []
    pt_m = re.search(r'<div class="product-text section-body">(.*?)</div>', html_text, re.S)
    if pt_m:
        for p in re.findall(r"<p>(.*?)</p>", pt_m.group(1), re.S):
            text = squeeze(p)
            if text:
                desc_paras.append(text)

    equipment = extract_equipment(html_text)
    calculator = extract_calculator(html_text)
    gallery_urls = extract_gallery(html_text)
    plan_urls = extract_plans(html_text)
    assets = build_asset_mapping(
        session, meta["slug"], gallery_urls, plan_urls, meta["facade_count"], refresh=refresh
    )

    # Normalize specs from option rows
    specs = {
        "dimensions_raw": None,
        "dimensions_m": None,
        "total_area_m2": None,
        "total_area_raw": None,
        "warm_area_m2": None,
        "floors": None,
        "rooms": None,
        "bathrooms": None,
        "bedrooms": None,
        "terraces_porches_balconies": None,
        "other_options": [],
    }
    prices = {}
    for opt in options:
        label, value = opt["label"], opt["value"]
        low = label.lower()
        if "размер" in low:
            specs["dimensions_raw"] = value
            nums = re.findall(r"\d+(?:[.,]\d+)?", value.replace("\u00d7", "*"))
            if len(nums) >= 2:
                specs["dimensions_m"] = {
                    "raw": value,
                    "values": [float(n.replace(",", ".")) for n in nums[:2]],
                }
        elif "общая площадь" in low:
            specs["total_area_raw"] = value
            m = re.search(r"(\d+(?:[.,]\d+)?)", value)
            if m:
                specs["total_area_m2"] = float(m.group(1).replace(",", "."))
        elif "жилая площадь" in low or "тёплая площадь" in low or "теплая площадь" in low:
            m = re.search(r"(\d+(?:[.,]\d+)?)", value)
            if m:
                specs["warm_area_m2"] = float(m.group(1).replace(",", "."))
        elif "этажность" in low:
            specs["floors"] = int(re.sub(r"\D", "", value) or 0) or None
        elif low.startswith("комнат") or "комнат:" in low:
            specs["rooms"] = int(re.sub(r"\D", "", value) or 0) or None
        elif "санузл" in low:
            specs["bathrooms"] = int(re.sub(r"\D", "", value) or 0) or None
        elif "спаль" in low:
            specs["bedrooms"] = int(re.sub(r"\D", "", value) or 0) or None
        elif any(w in low for w in ["террас", "веранд", "балкон", "крыльц"]):
            specs["terraces_porches_balconies"] = value
        elif "₽" in value or "руб" in value.lower() or "цена" in low:
            if "тёплый контур" in low or "теплый контур" in low:
                price_key = "warm_contour_price_rub"
            elif "утеплен" in low:
                price_key = "price_with_insulation_rub"
            else:
                price_key = re.sub(r"[^a-zа-я0-9]+", "_", low).strip("_")
            prices[price_key] = {
                "label": label,
                "raw": value,
                "rub": parse_int_rub(value),
            }
        else:
            specs["other_options"].append(opt)

    warm = prices.get("warm_contour_price_rub") or {}
    if not warm:
        for k, v in prices.items():
            if "контур" in v["label"].lower():
                prices["warm_contour_price_rub"] = v
                warm = v
                break

    def local_assets(group):
        return [a["local_path"] for a in assets if a["group"] == group]

    transcript = []
    for plan in FLOOR_PLAN_TRANSCRIPTS.get(meta["slug"], []):
        item = dict(plan)
        item["rooms"] = [dict(r) for r in plan["rooms"]]
        item["labeled_area_sum_m2"] = round(
            sum(r["area_m2"] for r in plan["rooms"] if r.get("area_m2") is not None), 2
        )
        transcript.append(item)

    return {
        "slug": meta["slug"],
        "name": meta["name"],
        "url": meta["url"],
        "page_title": page_title,
        "h1": h1,
        "badges": badges,
        "style": None,  # no explicit architectural style value is published on these pages
        "specs": specs,
        "prices": prices,
        "primary_price": {
            "label": warm.get("label"),
            "raw": warm.get("raw"),
            "rub": warm.get("rub"),
            "per_m2_rub": round(warm["rub"] / specs["total_area_m2"]) if warm.get("rub") and specs.get("total_area_m2") else None,
        },
        "room_breakdown_in_html": None,
        "room_breakdown_present": False,
        "room_breakdown_note": (
            "No textual room-by-room explication (экспликация помещений) is present in the page HTML. "
            "Room names/areas are shown only on the floor-plan images; see floor_plan_rooms_from_images."
        ),
        "floor_plan_rooms_from_images": transcript,
        "description_paragraphs": desc_paras,
        "description_text": "\n\n".join(desc_paras),
        "equipment_complectation": equipment,
        "calculator_form": calculator,
        "assets": assets,
        "images": {
            "exterior_renders": local_assets("exterior_render"),
            "facade_elevations": local_assets("facade_elevation"),
            "floor_plans": local_assets("floor_plan"),
        },
        "source_notes": {
            "html_cache": f"raw/{meta['slug']}.html",
            "gallery_count": len(gallery_urls),
            "plan_count": len(plan_urls),
            "gallery_urls": [BASE_URL + u for u in gallery_urls],
            "plan_urls": [BASE_URL + u for u in plan_urls],
            "json_ld_found": bool(re.search(r'application/ld\+json', html_text)),
            "inline_price_switcher_found": False,
        },
    }


def parse_catalog_card(catalog_html, slug):
    """Extract the catalog listing card for one project."""
    href = f'/catalog/doma-iz-brusa/{slug}/'
    pos = catalog_html.find(f'href="{href}"')
    if pos == -1:
        return None
    # Find enclosing card__inner start/end
    start = catalog_html.rfind('<div class="card__inner"', 0, pos)
    end = catalog_html.find('<div class="card__inner"', pos)
    block = catalog_html[start:end if end != -1 else pos + 8000]

    area_m = re.search(r'<div class="card-meta">\s*(.*?)\s*</div>', block, re.S)
    title_m = re.search(r'<div class="h6 card-title">\s*<a[^>]*>\s*(.*?)\s*</a>', block, re.S)
    text_m = re.search(r'<div class="card-text">\s*(.*?)\s*</div>', block, re.S)
    per_m2_m = re.search(r'<span[^>]*class="card-price_no"[^>]*>\s*(.*?)\s*</span>', block, re.S)
    add_m = re.search(r'<div class="additional-price">\s*(.*?)\s*</div>', block, re.S)
    desc_m = re.search(r'<div class="price-description">\s*(.*?)\s*</div>', block, re.S)
    thumb_m = re.search(r'<img[^>]+src="([^"]+)"', block)
    return {
        "area_raw": squeeze(area_m.group(1)) if area_m else None,
        "title": squeeze(title_m.group(1)) if title_m else None,
        "short_card_text": squeeze(text_m.group(1)) if text_m else None,
        "per_m2_price_raw": squeeze(per_m2_m.group(1)) if per_m2_m else None,
        "per_m2_price_rub": parse_int_rub(per_m2_m.group(1)) if per_m2_m else None,
        "additional_price_raw": squeeze(add_m.group(1)) if add_m else None,
        "price_description": squeeze(desc_m.group(1)) if desc_m else None,
        "thumbnail_url": (BASE_URL + thumb_m.group(1)) if thumb_m else None,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="Ignore HTML/image cache and re-fetch")
    args = parser.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    HOUSES_DIR.mkdir(parents=True, exist_ok=True)

    session = make_session()

    catalog_html = fetch(session, CATALOG_URL, RAW_DIR / "catalog_brusa.html", refresh=args.refresh)

    projects = []
    for meta in PROJECTS:
        print(f"→ {meta['name']} ({meta['url']})")
        html_text = fetch(session, meta["url"], RAW_DIR / f"{meta['slug']}.html", refresh=args.refresh)
        project = parse_project(html_text, meta, session, refresh=args.refresh)
        project["catalog_card"] = parse_catalog_card(catalog_html, meta["slug"])
        projects.append(project)
        print(
            f"   area={project['specs']['total_area_m2']} m2, "
            f"price={project['primary_price']['raw']}, "
            f"assets={len(project['assets'])}"
        )

    output = {
        "source": {
            "site": BASE_URL,
            "catalog_url": CATALOG_URL,
            "scraped_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "method": "HTTP GET + HTML parsing (requests + regex); no CAPTCHA / anti-bot bypass used",
        },
        "pricing_mechanics": {
            "project_page": (
                "Prices are hard-coded static HTML in the .option-value blocks. "
                "The 'Рассчитать стоимость строительства' form has material radios "
                "(Утепленный клееный брус 200х180, Клееный брус 200х180, "
                "Профилированный сухой брус 140х190, Другой материал), storey/roof/foundation selects "
                "and an area field, but its only JS handler serializes the form and POSTs it to /post.php "
                "as a lead request. No price is recalculated or displayed on variant switch."
            ),
            "catalog_card": (
                "Catalog cards show either 'от X р./м²' and/or 'Тёплый контур: от N р.' plus a static "
                "price description (клееный брус 200x180 мм, утепление GUTEX)."
            ),
            "wall_variants_on_project_page": [
                "Утепленный клееный брус (200х180) — calculator radio, checked by default",
                "Клееный брус (200х180) — calculator radio",
                "Профилированный сухой брус (140х190) — calculator radio",
                "Другой материал — calculator radio",
            ],
            "wall_variants_with_prices": None,
        },
        "projects": projects,
    }

    out_path = HOUSES_DIR / "projects.json"
    out_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"✓ Wrote {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
