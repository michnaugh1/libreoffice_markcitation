"""
Citation data model and document property storage.

All TOA data lives as a single JSON blob in the document's user-defined
properties under the key 'TOA_DATA'. The blob travels with the .odt file
automatically — no sidecar files, no external database.

Schema (v2):
{
  "citation_defs": {
    "<32-char hex uuid>": {
      "long_form":  "Brown v. Board of Education, 347 U.S. 483 (1954)",
      "short_form": "Brown v. Board of Education",
      "category":   "Cases"
    },
    ...
  },
  "citation_marks": {
    "<32-char hex uuid>": "<def_uuid>",
    ...
  },
  "custom_categories": ["Treatises"],
  "highlights_on": true,
  "passim_threshold": 5
}

Bookmarks remain named "TOA_<mark_uuid>", unchanged from v1.
Each mark UUID is the suffix of a bookmark; its def UUID points to the
citation metadata shared by all marks of the same case.

v1 documents (schema had a flat "citations" dict where each mark UUID also
held the metadata) are migrated automatically on first load.
"""

import json
import uuid
from com.sun.star.beans.PropertyAttribute import REMOVEABLE as PROP_REMOVEABLE

PROP_KEY = "TOA_DATA"
BOOKMARK_PREFIX = "TOA_"

# Standard legal TOA categories, in the conventional order they appear in
# court briefs and appellate submissions.
DEFAULT_CATEGORIES = [
    "Cases",
    "Constitutional Provisions",
    "Statutes",
    "Regulations",
    "Rules",
    "Other Authorities",
]

DEFAULT_PASSIM_THRESHOLD = 5

_EMPTY_DATA = {
    "citation_defs":  {},
    "citation_marks": {},
    "custom_categories": [],
    "highlights_on": True,
    "passim_threshold": DEFAULT_PASSIM_THRESHOLD,
}


def load(doc):
    """
    Load TOA data from the document's user-defined properties.
    Migrates v1 format transparently. Returns a dict matching the v2
    schema above; never raises.
    """
    props = doc.getDocumentProperties().getUserDefinedProperties()
    prop_info = props.getPropertySetInfo()
    if not prop_info.hasPropertyByName(PROP_KEY):
        return dict(_EMPTY_DATA)
    try:
        raw = props.getPropertyValue(PROP_KEY)
        data = json.loads(raw)
        if "citations" in data:
            _migrate_v1(data)
        # Forward-compat: ensure all top-level keys exist
        for key, default in _EMPTY_DATA.items():
            data.setdefault(key, default)
        return data
    except Exception:
        return dict(_EMPTY_DATA)


def _migrate_v1(data):
    """
    Upgrade v1 flat citations dict to v2 defs + marks in place.

    Groups v1 entries that share the same (long_form, short_form, category)
    tuple into a single definition, so re-used citations become one def
    pointed to by multiple marks.
    """
    old = data.pop("citations", {})
    defs  = {}
    marks = {}
    sig_to_def_id = {}
    for mark_id, info in old.items():
        sig = (
            info.get("long_form",  ""),
            info.get("short_form", ""),
            info.get("category",   ""),
        )
        if sig not in sig_to_def_id:
            def_id = new_id()
            sig_to_def_id[sig] = def_id
            defs[def_id] = {
                "long_form":  sig[0],
                "short_form": sig[1],
                "category":   sig[2],
            }
        marks[mark_id] = sig_to_def_id[sig]
    data["citation_defs"]  = defs
    data["citation_marks"] = marks


def save(doc, data):
    """
    Persist TOA data to the document's user-defined properties.
    Creates the property on first save; updates it thereafter.
    """
    props = doc.getDocumentProperties().getUserDefinedProperties()
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    prop_info = props.getPropertySetInfo()
    if prop_info.hasPropertyByName(PROP_KEY):
        props.setPropertyValue(PROP_KEY, raw)
    else:
        props.addProperty(PROP_KEY, PROP_REMOVEABLE, raw)


def all_categories(data):
    """Full ordered category list: standard + any user-defined ones."""
    return list(DEFAULT_CATEGORIES) + list(data.get("custom_categories", []))


def new_id():
    """Generate a unique ID (32-char hex, no dashes)."""
    return uuid.uuid4().hex


def bookmark_name(mark_id):
    return f"{BOOKMARK_PREFIX}{mark_id}"


def citation_id_from_bookmark(name):
    """Return the mark ID embedded in a bookmark name, or None."""
    if name.startswith(BOOKMARK_PREFIX):
        return name[len(BOOKMARK_PREFIX):]
    return None


# ── Mark / definition helpers ──────────────────────────────────────────────────

def def_id_for_mark(toa_data, mark_id):
    """Return the def_id for a mark, or None."""
    return toa_data["citation_marks"].get(mark_id)


def get_def(toa_data, def_id):
    """Return the definition dict for a def_id, or None."""
    return toa_data["citation_defs"].get(def_id)


def def_for_mark(toa_data, mark_id):
    """Return (def_id, def_dict) for a mark, or (None, None)."""
    def_id = toa_data["citation_marks"].get(mark_id)
    if def_id is None:
        return None, None
    return def_id, toa_data["citation_defs"].get(def_id)


def new_def(toa_data, long_form, short_form, category):
    """Create a new citation definition and return its def_id."""
    def_id = new_id()
    toa_data["citation_defs"][def_id] = {
        "long_form":  long_form,
        "short_form": short_form,
        "category":   category,
    }
    return def_id


def add_mark(toa_data, mark_id, def_id):
    """Record that bookmark mark_id corresponds to definition def_id."""
    toa_data["citation_marks"][mark_id] = def_id


def remove_mark(toa_data, mark_id):
    """
    Remove a mark. If no other marks still reference its definition,
    the definition is removed too (orphan cleanup).
    """
    def_id = toa_data["citation_marks"].pop(mark_id, None)
    if def_id is None:
        return
    still_used = any(d == def_id for d in toa_data["citation_marks"].values())
    if not still_used:
        toa_data["citation_defs"].pop(def_id, None)
