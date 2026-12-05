"""
Build a clean, reviewable catalog.json from the HIT product spreadsheets.

    python scripts/catalog/build_catalog.py \
        --products "../HIT_All_Products_Combined_Backend_Upload_Updated (1).xlsx" \
        --images   "../HIT_Product_Image_List.xlsx" \
        --image-dir "../HIT_Product_Images/HIT_Product_Images"

The spreadsheet has a handful of rows where cells drifted into neighbouring
columns. Those are repaired explicitly in ROW_FIXES below (keyed by Excel row
number) instead of with guesswork, so every correction is visible and reviewable.
The importer (scripts/import-hit-catalog.ts) only ever reads catalog.json.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import openpyxl

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]  # d:/Projects/HIT

# ---------------------------------------------------------------------------
# Category structure: the sheet has 25 fine-grained categories (many with one
# product). The site groups them into a few top-level categories; the finer
# grouping is kept as `subCategory` and used for filter chips on category pages.
# ---------------------------------------------------------------------------

CATEGORIES = [
    {
        "key": "hardness",
        "name": "Hardness Testing",
        "icon": "Gauge",
        "description": "Brinell, Vickers, micro Vickers and portable Leeb/UCI hardness testers for metals and alloys, with measurement systems and accessories.",
    },
    {
        "key": "utm",
        "name": "Universal Testing Machines",
        "icon": "ArrowUpDown",
        "description": "Servo-controlled universal testing machines, compression testers and extensometers for tensile, compression and flexural testing.",
    },
    {
        "key": "material",
        "name": "Material Testing",
        "icon": "FlaskConical",
        "description": "Torsion, fatigue, cupping, end-quench and scratch hardness testers for evaluating material properties.",
    },
    {
        "key": "impact",
        "name": "Impact Testing",
        "icon": "Hammer",
        "description": "Charpy and Izod impact testing machines, notch broaching machines and impact testing accessories.",
    },
    {
        "key": "microscopes",
        "name": "Microscopes",
        "icon": "Microscope",
        "description": "Metallurgical, stereo zoom, digital video and monocular zoom microscopes, magnifiers and microscope accessories.",
    },
    {
        "key": "digital-microscopes",
        "name": "Digital Microscopes & Slide Scanners",
        "icon": "MonitorSmartphone",
        "description": "CILIKA digital microscopes and MICALYS whole slide scanners for digital pathology, education and telepathology.",
    },
    {
        "key": "projectors",
        "name": "Profile Projectors",
        "icon": "Projector",
        "description": "Horizontal and vertical profile projectors for non-contact dimensional measurement and contour inspection.",
    },
]

# sheet category -> (top-level category key, sub-category label)
CATEGORY_MAP = {
    "Brinell Hardness Testing Machines": ("hardness", "Brinell Hardness Testers"),
    "Brinell Hardness Testing Accessories": ("hardness", "Brinell Hardness Testers"),
    "Brinell Hardness Testing / Measurement Systems": ("hardness", "Brinell Hardness Testers"),
    "Portable Brinell Hardness Testers": ("hardness", "Portable Hardness Testers"),
    "Vickers Hardness Testing Machine": ("hardness", "Vickers Hardness Testers"),
    "Hardness Testing": ("hardness", None),  # resolved per product below
    "Universal Testing Machine": ("utm", "Universal Testing Machines"),
    "UTM Accessories": ("utm", "UTM Accessories"),
    "Compression Testing Machine": ("utm", "Compression Testing Machines"),
    "Torsion Testing Machine": ("material", "Torsion Testing"),
    "Fatigue Testing Machines": ("material", "Fatigue Testing"),
    "Material Testing Equipment": ("material", "Material Testing Equipment"),
    "Coating & Paint Testing": ("material", "Coating & Paint Testing"),
    "Impact Testing Machines": ("impact", "Impact Testing Machines"),
    "Impact Testing Accessories": ("impact", "Impact Testing Accessories"),
    "Impact Specimen Notch Broaching Machines": ("impact", "Notch Broaching Machines"),
    "Metallurgical Microscopes": ("microscopes", "Metallurgical Microscopes"),
    "Stereo Zoom Microscopes": ("microscopes", "Stereo Zoom Microscopes"),
    "Digital Video Microscopes": ("microscopes", "Digital Video Microscopes"),
    "Monocular Zoom Microscopes": ("microscopes", "Monocular Zoom Microscopes"),
    "Microscope Accessories": ("microscopes", "Microscope Accessories"),
    "Illuminated Magnifiers": ("microscopes", "Illuminated Magnifiers"),
    "Digital Microscopes": ("digital-microscopes", "Digital Microscopes"),
    "Whole Slide Scanners": ("digital-microscopes", "Whole Slide Scanners"),
    "Optical Measuring Instruments": ("projectors", "Profile Projectors"),
}

SUBCATEGORY_BY_PRODUCT = {
    "Micro Vickers Hardness Tester": "Vickers Hardness Testers",
    "Portable Leeb Hardness Tester QH5 Series": "Portable Hardness Testers",
    "Portable Leeb + UCI Hardness Tester QH7 Series": "Portable Hardness Testers",
}

# Clean product names (sheet name -> site name). Everything else is just trimmed.
PRODUCT_RENAMES = {
    "DIGITAL Impact Testing Machine": "Digital Impact Testing Machine",
    "DOUBLE STAND Digital Impact Testing Machine": "Double Stand Digital Impact Testing Machine",
}

# Names used in the Variants / Accessories sheets that differ from the product name.
PRODUCT_ALIASES = {
    "Metallurgical Microscope (Reflected & Transmitted Light)": "Metallurgical Microscope (upright)",
    "HD Digital Video Microscope": "Digital Video Microscope",
    # Accessories sheet uses the image-file style names for the impact machines
    "Impact Testing Machine": "DIGITAL Impact Testing Machine",
    "Digital Impact Testing Machine": "DOUBLE STAND Digital Impact Testing Machine",
}

# ---------------------------------------------------------------------------
# Product sheet column layout (0-based)
# ---------------------------------------------------------------------------
P_NAME, P_CAT, P_BRAND, P_SERIES, P_MODEL, P_FEAT, P_SHORT, P_DESC, P_APPS = range(9)
P_FEATURES = range(9, 15)
P_STANDARDS = range(15, 19)
P_SPECS = range(19, 31, 2)
P_META_TITLE, P_META_DESC, P_META_KW, P_OG_TITLE, P_OG_DESC = 36, 37, 38, 39, 40

# Repairs for rows whose cells drifted. Each entry overrides parsed fields.
#   specs: list of (label, value) - replaces the parsed spec table
#   standards: list - replaces parsed standards
#   seo: dict of column indices to read each SEO field from
#   features: replaces parsed features
ROW_FIXES: dict[int, dict] = {
    5: {
        "specs_cols": [(19, 20), (21, 22), (23, 24), (25, 26), (27, 28)],
        "seo": {"metaTitle": 34, "metaDescription": 35, "metaKeywords": 36, "ogTitle": 37, "ogDescription": 38},
    },
    7: {
        "standards": [],  # cells held tags ("Brinell", "Production Testing"), not standards
        "specs_cols": [(18, 19), (20, 21), (22, 23), (24, 25), (26, 27)],
        "seo": {"metaTitle": 33, "metaDescription": 34, "metaKeywords": 35, "ogTitle": 39, "ogDescription": 37},
    },
    8: {"seo": {"metaTitle": 35, "metaDescription": 36, "metaKeywords": 37, "ogTitle": 38, "ogDescription": 39}},
    10: {
        "specs_cols": [(20, 21), (22, 23), (24, 25), (26, 27), (28, 29), (30, 31)],
        "seo": {"metaTitle": 37, "metaDescription": 38, "metaKeywords": 39, "ogTitle": 40},
    },
    12: {
        "standards": [],  # cells held spec summaries, not standards
        "specs_cols": [(20, 21), (22, 23), (24, 25), (26, 27), (28, 29), (30, 31), (32, 33), (34, 35)],
        "seo": {},
    },
    13: {
        # label and value were typed into the same cell
        "specs": [
            ("Maximum Bending Moment", "2 Nm"),
            ("Adjustable Bending Moment", "2.5–20 Nm"),
            ("Specimen Gripping Diameter", "12 mm"),
            ("Specimen Testing Diameter", "8 mm"),
            ("Rotating Speed", "4200 rpm"),
            ("Bending Moment Accuracy", "±1%"),
        ],
        "seo": {"metaTitle": 35, "metaDescription": 36, "metaKeywords": 37, "ogTitle": 38, "ogDescription": 39},
    },
    15: {
        "specs_cols_extra_first": [("Test Method", 20)],
        "specs_cols": [(21, 22), (25, 26), (27, 28), (29, 30), (31, 32)],
        # feature 6 carried the standards text
        "standards": ["ASTM E-10", "ASTM E-110", "ISO 17025"],
        "feature_overrides": {5: "Calibrated with traceability to NIST"},
    },
    40: {
        "specs_cols": [(19, 20), (21, 22), (23, 24), (25, 26), (27, 28), (29, 30), (31, 32)],
        "seo": {"metaTitle": 38, "metaDescription": 39, "metaKeywords": 40},
    },
}

# Variant rows with a blank model name: names taken from the product's model code list / source URL.
VARIANT_MODEL_FIXES = {
    87: "HT-1000AT-V6",
    88: "HT-1000ADT-V5",
    91: "HT-1000 / HT-1000AD",
    93: "RIM-14",
    94: "RIM-10",
    95: "RIM-10D",
    96: "RIM-8",
    97: "RIM-5",
    98: "RIM-300U / RIM-500U",
    99: "TZM-7045T-T1",
    100: "TZM-7045T-T2",
    101: "TZM6565T-T3",
    102: "TZM7050T-R3L",
    103: "TZM8050T-T9L",
    104: "RIM-12-LCD",
    105: "RIM-12LCD-3D",
    106: "TLB50-T3A",
    107: "TDN45-T1",
}

# Variant rows whose parent cell is blank but must NOT inherit the row above.
VARIANT_PARENT_FIXES = {11: "Brinell Hardness Testing Accessories"}

# A real standard has a body *and* a number ("IS 2281", "ASTM E-10"); bare "ASTM" is dropped.
STANDARD_RE = re.compile(r"\b(?:(?:ASTM|ISO|IS|BS|EN|DIN|JIS|ASME|IEC)\s+)*(ASTM|ISO|IS|BS|EN|DIN|JIS|ASME|IEC)\b[\s:.\-]*[A-Z]?[\s\-]?\d[\w.:/\-]*(?:\s*\([^)]*\))?", re.I)
PLACEHOLDER_LINKS = {"model-dependent", "all models", "all"}
EMPTY_LOAD_VALUES = {"not specified", "not applicable", "n/a", "na", "-", "model-dependent"}

warnings: list[str] = []


def clean(v) -> str:
    if v is None:
        return ""
    s = str(v).replace("\r", "").strip()
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{2,}", "\n", s)
    return s


def norm_key(s: str) -> str:
    return re.sub(r"\s+", " ", clean(s)).lower()


def split_list(s: str) -> list[str]:
    return [x.strip() for x in re.split(r"[;,]", s or "") if x.strip()]


def split_applications(s: str) -> list[str]:
    s = clean(s).rstrip(".")
    if not s:
        return []
    parts = re.split(r";|\n", s) if (";" in s or "\n" in s) else s.split(",")
    out = []
    for p in parts:
        p = p.strip().rstrip(".").strip()
        if p:
            out.append(p[0].upper() + p[1:])
    return out


def filter_standards(values: list[str], ctx: str) -> list[str]:
    keep = []
    for v in values:
        v = clean(v)
        if not v:
            continue
        m = STANDARD_RE.search(v)
        if m and m.start() == 0:
            keep.append(v)
        elif m:
            keep.append(m.group(0).strip())
            warnings.append(f"{ctx}: trimmed standard {v!r} -> {m.group(0).strip()!r}")
        else:
            warnings.append(f"{ctx}: dropped non-standard value from Standards: {v!r}")
    return keep


def spec_pairs(row, cols) -> list[dict]:
    out = []
    for lc, vc in cols:
        label, value = clean(row[lc]), clean(row[vc])
        if label and value:
            out.append({"label": label, "value": value})
    return out


def load_image_map(path: Path, image_dir: Path) -> dict[int, str]:
    ws = openpyxl.load_workbook(path).worksheets[0]
    out: dict[int, str] = {}
    for r in ws.iter_rows(min_row=2, values_only=True):
        if not r[1] or not r[4]:
            continue
        fname = clean(r[4])
        if not (image_dir / fname).exists():
            warnings.append(f"image list row {r[0]}: file not found: {fname}")
            continue
        out[int(r[1])] = fname
    return out


def build_products(ws, image_map: dict[int, str]) -> list[dict]:
    products = []
    for rn in range(5, ws.max_row + 1):
        row = [c.value for c in ws[rn]] + [None] * 10
        raw_name = clean(row[P_NAME])
        if not raw_name:
            continue
        ctx = f"products row {rn} ({raw_name})"
        fix = ROW_FIXES.get(rn, {})

        sheet_cat = clean(row[P_CAT])
        if sheet_cat not in CATEGORY_MAP:
            raise SystemExit(f"{ctx}: unmapped category {sheet_cat!r}")
        cat_key, sub = CATEGORY_MAP[sheet_cat]
        sub = SUBCATEGORY_BY_PRODUCT.get(raw_name, sub)
        if not sub:
            raise SystemExit(f"{ctx}: no sub-category for {sheet_cat!r}")

        features = [clean(row[i]) for i in P_FEATURES]
        for idx, val in fix.get("feature_overrides", {}).items():
            features[idx] = val
        features = [f for f in features if f]

        if "standards" in fix:
            standards = fix["standards"]
        else:
            standards = filter_standards([row[i] for i in P_STANDARDS], ctx)

        if "specs" in fix:
            specs = [{"label": l, "value": v} for l, v in fix["specs"]]
        else:
            cols = fix.get("specs_cols") or [(i, i + 1) for i in P_SPECS]
            specs = [{"label": l, "value": clean(row[c])} for l, c in fix.get("specs_cols_extra_first", [])]
            specs += spec_pairs(row, cols)

        seo_cols = fix.get(
            "seo",
            {
                "metaTitle": P_META_TITLE,
                "metaDescription": P_META_DESC,
                "metaKeywords": P_META_KW,
                "ogTitle": P_OG_TITLE,
                "ogDescription": P_OG_DESC,
            },
        )
        seo = {k: clean(row[c]) for k, c in seo_cols.items()}
        seo = {k: v for k, v in seo.items() if v}
        if "metaKeywords" in seo:
            seo["metaKeywords"] = ", ".join(dict.fromkeys(split_list(seo["metaKeywords"])))

        hero = image_map.get(rn)
        if not hero:
            warnings.append(f"{ctx}: no image")

        products.append(
            {
                "excelRow": rn,
                "sheetName": raw_name,
                "name": PRODUCT_RENAMES.get(raw_name, raw_name),
                "category": cat_key,
                "subCategory": sub,
                "brand": clean(row[P_BRAND]),
                "series": clean(row[P_SERIES]),
                "modelCode": clean(row[P_MODEL]),
                "isFeatured": clean(row[P_FEAT]).lower() == "yes",
                "shortDescription": clean(row[P_SHORT]),
                "description": clean(row[P_DESC]),
                "applications": split_applications(row[P_APPS]),
                "keyFeatures": features,
                "standardsSupported": standards,
                "specTable": specs,
                "heroImage": hero,
                **seo,
            }
        )
    return products


def resolve_product(name: str, by_key: dict[str, dict]) -> dict | None:
    n = clean(name)
    n = PRODUCT_ALIASES.get(n, n)
    return by_key.get(norm_key(n))


def build_variants(ws, by_key: dict[str, dict]) -> list[dict]:
    variants = []
    current_parent = None
    order: dict[str, int] = {}
    for rn in range(5, ws.max_row + 1):
        row = [c.value for c in ws[rn]] + [None] * 10
        parent_name, model, vtype = clean(row[0]), clean(row[1]), clean(row[2])
        parent_name = VARIANT_PARENT_FIXES.get(rn, parent_name)
        if parent_name:
            current_parent = resolve_product(parent_name, by_key)
            if current_parent is None:
                warnings.append(f"variants row {rn}: unknown parent {parent_name!r} - row skipped")
                continue
        model = VARIANT_MODEL_FIXES.get(rn, model)
        if not model:
            if any(clean(x) for x in row[2:22]):
                warnings.append(f"variants row {rn}: no model name - row skipped")
            continue
        if current_parent is None:
            continue

        ctx = f"variants row {rn} ({model})"
        pname = current_parent["name"]
        order[pname] = order.get(pname, 0) + 1

        def load(v):
            v = clean(v)
            return "" if v.lower() in EMPTY_LOAD_VALUES else v

        variants.append(
            {
                "excelRow": rn,
                "product": pname,
                "modelName": model,
                "type": vtype,
                "displayOrder": order[pname],
                "featuredVariant": clean(row[4]).lower() == "yes",
                "majorLoads": load(row[5]),
                "minorLoads": load(row[6]),
                "resolution": load(row[7]),
                "shortDescription": clean(row[8]),
                "features": [clean(row[i]) for i in (9, 10, 11) if clean(row[i])],
                "standards": filter_standards([row[12], row[13]], ctx),
                "specTable": spec_pairs(row, [(14, 15), (16, 17), (18, 19), (20, 21)]),
            }
        )
    return variants


def build_accessories(ws, by_key: dict[str, dict], variants: list[dict]) -> list[dict]:
    variant_index = {}
    for v in variants:
        variant_index[(v["product"], norm_key(v["modelName"]))] = v
        for part in v["modelName"].split(" / "):  # "RIM-300U / RIM-500U" also matches "RIM-300U"
            variant_index.setdefault((v["product"], norm_key(part)), v)
    merged: dict[tuple, dict] = {}
    for rn in range(4, ws.max_row + 1):
        row = [c.value for c in ws[rn]] + [None] * 6
        name = clean(row[0])
        if not name:
            continue
        ctx = f"accessories row {rn} ({name})"
        category = clean(row[1]).lower()
        if category not in ("standard", "optional"):
            warnings.append(f"{ctx}: category {category!r} -> 'optional'")
            category = "optional"
        desc = clean(row[2])

        products = []
        for pn in split_list(clean(row[4])):
            p = resolve_product(pn, by_key)
            if p is None:
                warnings.append(f"{ctx}: unknown product {pn!r}")
            elif p["name"] not in products:
                products.append(p["name"])
        if not products:
            warnings.append(f"{ctx}: not linked to any product - skipped")
            continue

        linked_variants = []
        for vn in split_list(clean(row[5])):
            if vn.lower() in PLACEHOLDER_LINKS:
                continue
            hit = next((variant_index[(p, norm_key(vn))] for p in products if (p, norm_key(vn)) in variant_index), None)
            if hit is None:
                warnings.append(f"{ctx}: unknown variant {vn!r}")
            else:
                linked_variants.append({"product": hit["product"], "modelName": hit["modelName"]})

        key = (norm_key(name), category, norm_key(desc))
        acc = merged.setdefault(
            key, {"name": name, "category": category, "description": desc, "products": [], "variants": []}
        )
        for p in products:
            if p not in acc["products"]:
                acc["products"].append(p)
        for v in linked_variants:
            if v not in acc["variants"]:
                acc["variants"].append(v)
    return list(merged.values())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--products", default=str(ROOT / "HIT_All_Products_Combined_Backend_Upload_Updated (1).xlsx"))
    ap.add_argument("--images", default=str(ROOT / "HIT_Product_Image_List.xlsx"))
    ap.add_argument("--image-dir", default=str(ROOT / "HIT_Product_Images" / "HIT_Product_Images"))
    ap.add_argument("--out", default=str(HERE / "catalog.json"))
    args = ap.parse_args()

    image_dir = Path(args.image_dir).resolve()
    image_map = load_image_map(Path(args.images), image_dir)

    wb = openpyxl.load_workbook(args.products)
    products = build_products(wb.worksheets[0], image_map)
    names = [p["name"] for p in products]
    dupes = {n for n in names if names.count(n) > 1}
    if dupes:
        raise SystemExit(f"duplicate product names: {dupes}")
    by_key = {norm_key(p["sheetName"]): p for p in products}
    by_key.update({norm_key(p["name"]): p for p in products})

    variants = build_variants(wb.worksheets[1], by_key)
    accessories = build_accessories(wb.worksheets[2], by_key, variants)

    used_cats = {p["category"] for p in products}
    categories = [dict(c, sortOrder=i + 1) for i, c in enumerate(CATEGORIES) if c["key"] in used_cats]

    catalog = {
        "imageDir": str(image_dir),
        "categories": categories,
        "products": products,
        "variants": variants,
        "accessories": accessories,
    }
    Path(args.out).write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")

    out = sys.stdout
    print(f"wrote {args.out}", file=out)
    print(
        f"  categories={len(categories)} products={len(products)} variants={len(variants)} "
        f"accessories={len(accessories)} images={sum(1 for p in products if p['heroImage'])}",
        file=out,
    )
    for c in categories:
        ps = [p for p in products if p["category"] == c["key"]]
        subs = sorted({p["subCategory"] for p in ps})
        print(f"  - {c['name']}: {len(ps)} products; sub-categories: {', '.join(subs)}", file=out)
    no_var = [p["name"] for p in products if not any(v["product"] == p["name"] for v in variants)]
    if no_var:
        print(f"  products without variants: {no_var}", file=out)
    if warnings:
        print(f"\n{len(warnings)} warnings:", file=out)
        for w in warnings:
            print("  - " + w, file=out)


if __name__ == "__main__":
    main()
