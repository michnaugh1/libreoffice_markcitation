"""
Table of Authorities generation.

Inserts a formatted TOA at the current cursor position.

Output format:
    TABLE OF AUTHORITIES                    ← bold, centred
                              Page          ← right-aligned tab
    Cases                                   ← bold, underlined heading
    Brown v. Board, 347 U.S. 483 (1954)... 3, 7   ← dot-leader entry
    Statutes
    42 U.S.C. § 1983...................... passim
"""

import uno
from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
from toa.document import NO_CHAR_STYLE

TOA_TABLE_BOOKMARK = "TOA_TABLE"
TOA_SECTION_NAME = "TOA_SECTION"

# ── Formatting constants ───────────────────────────────────────────────────────
_ALIGN_LEFT   = uno.Enum("com.sun.star.style.ParagraphAdjust", "LEFT")
_ALIGN_CENTER = uno.Enum("com.sun.star.style.ParagraphAdjust", "CENTER")
_BOLD         = 150.0   # com.sun.star.awt.FontWeight.BOLD
_NORMAL       = 100.0   # com.sun.star.awt.FontWeight.NORMAL
_UL_SINGLE    = 1       # com.sun.star.awt.FontUnderline.SINGLE
_UL_NONE      = 0       # com.sun.star.awt.FontUnderline.NONE
_TAB_RIGHT     = uno.Enum("com.sun.star.style.TabAlign", "RIGHT")
_POSTURE_NONE  = uno.Enum("com.sun.star.awt.FontSlant", "NONE")
_POSTURE_ITALIC = uno.Enum("com.sun.star.awt.FontSlant", "ITALIC")


# ── Public entry point ─────────────────────────────────────────────────────────

def _build_by_cat(toa_data, pages_map, passim_threshold):
    """Group citation marks by def_id, format page lists, and sort within categories."""
    from toa import data as D

    groups = {}
    for mark_id, def_id in toa_data["citation_marks"].items():
        cit = D.get_def(toa_data, def_id)
        if cit is None:
            continue
        bm_name = D.bookmark_name(mark_id)
        page = pages_map.get(bm_name)
        if page is None:
            continue
        if def_id not in groups:
            groups[def_id] = {
                "category":   cit["category"],
                "long_form":  cit["long_form"],
                "pages":      set(),
                "first_page": page,
            }
        groups[def_id]["pages"].add(page)
        if page < groups[def_id]["first_page"]:
            groups[def_id]["first_page"] = page
            groups[def_id]["long_form"]  = cit["long_form"]

    by_cat = {}
    for info in groups.values():
        pages = sorted(info["pages"])
        pages_str = "passim" if len(pages) > passim_threshold \
                    else ", ".join(str(p) for p in pages)
        by_cat.setdefault(info["category"], []).append(
            (info["long_form"].lower(), info["long_form"], pages_str)
        )
    for entries in by_cat.values():
        entries.sort()   # sort by lowercased long_form

    categories = D.all_categories(toa_data)
    for cat in by_cat.keys():
        if cat not in categories:
            categories.append(cat)
    return categories, by_cat


def existing_table_kind(doc):
    """
    Describe the Table of Authorities already in *doc*:
      "range"   – TOA_TABLE bookmark spans the table (1.3.1+; survives .docx)
      "section" – TOA_SECTION from 1.2.0/1.3.0 (.odt only; .docx drops section names)
      "point"   – pre-1.2.0 point bookmark; the table's extent is unknown
      None      – no table
    "range" and "section" can be updated in place.
    """
    bookmarks = doc.getBookmarks()
    try:
        if bookmarks.hasByName(TOA_TABLE_BOOKMARK) and \
                bookmarks.getByName(TOA_TABLE_BOOKMARK).getAnchor().getString().strip():
            return "range"
    except Exception:
        pass
    try:
        sections = doc.getTextSections()
        if sections.hasByName(TOA_SECTION_NAME) and \
                sections.getByName(TOA_SECTION_NAME).getAnchor().getString().strip():
            return "section"
    except Exception:
        pass
    return "point" if bookmarks.hasByName(TOA_TABLE_BOOKMARK) else None


def _clear_existing(doc, text):
    """
    Remove an existing table that can be replaced in place and return a collapsed
    cursor where the new one goes, or None to insert at the view cursor.
    Also drops any TOA_SECTION (it becomes a stray section break in .docx) and any
    old point TOA_TABLE marker (the user already confirmed a second table).
    """
    bookmarks = doc.getBookmarks()
    cursor = None
    if bookmarks.hasByName(TOA_TABLE_BOOKMARK):
        bm = bookmarks.getByName(TOA_TABLE_BOOKMARK)
        anchor = bm.getAnchor()
        if anchor.getString().strip():
            cur = text.createTextCursorByRange(anchor)
            text.removeTextContent(bm)
            cur.setString("")
            cursor = text.createTextCursorByRange(cur.getStart())
    sections = doc.getTextSections()
    if sections.hasByName(TOA_SECTION_NAME):
        sec = sections.getByName(TOA_SECTION_NAME)
        sec_range = sec.getAnchor()
        if cursor is None and sec_range.getString().strip():
            sec_range.setString("")
            cursor = text.createTextCursorByRange(sec_range.getStart())
        text.removeTextContent(sec)   # keeps its (now empty) text
    if bookmarks.hasByName(TOA_TABLE_BOOKMARK):
        text.removeTextContent(bookmarks.getByName(TOA_TABLE_BOOKMARK))
    return cursor


def _mark_table(doc, text, cursor, inserted):
    """Make TOA_TABLE span the *inserted* characters that end at *cursor*."""
    r = text.createTextCursorByRange(cursor.getStart())
    left = inserted
    while left > 0:                      # goLeft takes a 16-bit count
        k = min(left, 10000)
        if not r.goLeft(k, True):
            raise RuntimeError("could not select the inserted table")
        left -= k
    bm = doc.createInstance("com.sun.star.text.Bookmark")
    bm.setName(TOA_TABLE_BOOKMARK)
    text.insertTextContent(r, bm, True)


def generate(doc, frame, toa_data, passim_threshold=None):
    """
    Build and insert a Table of Authorities at the current cursor position.

    Returns (success: bool, error_message: str | None).
    """
    from toa import data as D, document as DOC

    if passim_threshold is None:
        passim_threshold = toa_data.get("passim_threshold", D.DEFAULT_PASSIM_THRESHOLD)

    citation_marks = toa_data["citation_marks"]
    if not citation_marks:
        return False, "No citations are marked in this document."

    controller = frame.getController()
    if not hasattr(controller, "getViewCursor"):
        return False, "Cannot insert Table of Authorities in this view (e.g. Print Preview)."
    view_cursor = controller.getViewCursor()
    text = doc.getText()
    if existing_table_kind(doc) in (None, "point") and view_cursor.getText() != text:
        return False, (
            "Place your cursor in the main document body (not inside a table, "
            "footnote, or frame) before building the Table of Authorities."
        )
    insert_range = view_cursor.getStart()

    um = doc.getUndoManager()
    in_ctx = False
    doc.lockControllers()
    try:
        try:
            um.enterUndoContext("Insert Table of Authorities")
            in_ctx = True
        except Exception:
            pass
        # ── Collect page numbers ──────────────────────────────────────────────────
        # Fetch all pages in a single batch sequential sweep to optimize performance.
        bm_names = [D.bookmark_name(mid) for mid in citation_marks.keys()]
        pages_map = DOC.get_bookmark_pages(doc, bm_names)

        categories, by_cat = _build_by_cat(toa_data, pages_map, passim_threshold)
        if not by_cat:
            return False, (
                "Could not determine page numbers for any citations.\n\n"
                "Make sure the document is open in Print Layout view, not Web View."
            )

        # ── Insert ────────────────────────────────────────────────────────────────
        # Replace an existing table in place (TOA_TABLE range or legacy TOA_SECTION),
        # else insert at the cursor. The table is marked by a TOA_TABLE bookmark that
        # spans it: bookmarks survive .docx, named sections do not.
        cursor = _clear_existing(doc, text)
        if cursor is None:
            cursor = text.createTextCursorByRange(insert_range)

        tab_pos = _text_width(doc, cursor) - 100   # 1 mm from right edge of text area
        inserted = _insert_all(text, cursor, categories, by_cat, tab_pos)
        _mark_table(doc, text, cursor, inserted)

        # Re-check page numbers in case inserting/resizing the TOA shifted pagination
        pages_map_after = DOC.get_bookmark_pages(doc, bm_names)
        if pages_map_after != pages_map:
            categories, by_cat = _build_by_cat(toa_data, pages_map_after, passim_threshold)
            if by_cat:
                cursor = _clear_existing(doc, text)
                inserted = _insert_all(text, cursor, categories, by_cat, tab_pos)
                _mark_table(doc, text, cursor, inserted)

    finally:
        if in_ctx:
            try:
                um.leaveUndoContext()
            except Exception:
                pass
        doc.unlockControllers()

    return True, None


# ── Helpers ────────────────────────────────────────────────────────────────────

def _text_width(doc, cursor):
    """
    Return the text-area width in 1/100 mm (page width minus both margins).
    Falls back to 15240 (~6 in) if the page style cannot be read.
    """
    try:
        page_styles = doc.getStyleFamilies().getByName("PageStyles")
        try:
            # Query the page style active at the cursor position
            style_name = cursor.PageStyleName
            s = page_styles.getByName(style_name)
            return s.Width - s.LeftMargin - s.RightMargin
        except Exception:
            # Fallback to checking default page styles if dynamic query fails
            for name in ("Default Page Style", "Default Style", "Standard"):
                try:
                    s = page_styles.getByName(name)
                    return s.Width - s.LeftMargin - s.RightMargin
                except Exception:
                    continue
    except Exception:
        pass
    return 15240


def _dot_tab(position):
    """Create a right-justified, dot-filled tab stop at *position* (1/100 mm)."""
    tab = uno.createUnoStruct("com.sun.star.style.TabStop")
    tab.Position   = position
    tab.Alignment  = _TAB_RIGHT
    tab.FillChar    = '.'
    tab.DecimalChar = '.'
    return tab


def _set(cursor, prop, val):
    """setPropertyValue, silently ignoring unsupported properties."""
    try:
        cursor.setPropertyValue(prop, val)
    except Exception:
        pass


def _set_tab_stops(cursor, tab_stops):
    """
    Set ParaTabStops with an explicit UNO type so LO knows the element type.
    Without this, Python UNO can't infer the struct sequence type and silently
    falls back to default tab stops. uno.Any must be passed via uno.invoke.
    """
    typed = uno.Any("[]com.sun.star.style.TabStop", tab_stops)
    uno.invoke(cursor, "setPropertyValue", ("ParaTabStops", typed))


def _para(text, cursor, content,
          align=None, bold=False, underline=False, tab_stops=()):
    """
    Emit one paragraph: set formatting, insert text, insert paragraph break.

    All properties are set explicitly on every call so that paragraphs never
    accidentally inherit stray formatting from the cursor's starting position
    (e.g. the 'TOA Citation Mark' style if the cursor was inside a citation).
    """
    _set(cursor, "ParaStyleName",  "Standard")
    _set(cursor, "CharStyleName",  NO_CHAR_STYLE) # strip any char style
    _set(cursor, "CharHighlight",  -1)            # no highlight (COL_TRANSPARENT)
    _set(cursor, "CharPosture",    _POSTURE_NONE)
    _set(cursor, "CharWeight",     _BOLD if bold else _NORMAL)
    _set(cursor, "CharUnderline",  _UL_SINGLE if underline else _UL_NONE)
    _set(cursor, "ParaAdjust",     align or _ALIGN_LEFT)
    _set_tab_stops(cursor, tab_stops)
    _set(cursor, "ParaLeftMargin", 0)
    _set(cursor, "ParaFirstLineIndent", 0)

    text.insertString(cursor, content, False)
    text.insertControlCharacter(cursor, PARAGRAPH_BREAK, False)
    return len(content) + 1


def _insert_all(text, cursor, categories, by_cat, tab_pos):
    """Insert every TOA paragraph in order; return the number of characters inserted
    (one per paragraph break included), used to mark the table's extent."""
    dots = (_dot_tab(tab_pos),)
    n = 0

    # Title
    n += _para(text, cursor, "TABLE OF AUTHORITIES", align=_ALIGN_CENTER, bold=True)

    # Blank line after title
    n += _para(text, cursor, "")

    first_cat = True
    for category in categories:
        if category not in by_cat:
            continue
        if not first_cat:
            n += _para(text, cursor, "")   # blank line between categories
        first_cat = False

        # Category heading
        n += _para(text, cursor, category, bold=True, underline=True)

        # Citation entries: long form + tab + page numbers (italicize 'passim')
        for _, long_form, pages_str in by_cat[category]:
            if pages_str == "passim":
                _set(cursor, "ParaStyleName", "Standard")
                _set(cursor, "CharStyleName", NO_CHAR_STYLE)
                _set(cursor, "CharHighlight", -1)
                _set(cursor, "CharPosture", _POSTURE_NONE)
                _set(cursor, "CharWeight", _NORMAL)
                _set(cursor, "CharUnderline", _UL_NONE)
                _set(cursor, "ParaAdjust", _ALIGN_LEFT)
                _set_tab_stops(cursor, dots)
                _set(cursor, "ParaLeftMargin", 0)
                _set(cursor, "ParaFirstLineIndent", 0)
                text.insertString(cursor, f"{long_form}\t", False)
                _set(cursor, "CharPosture", _POSTURE_ITALIC)
                text.insertString(cursor, "passim", False)
                _set(cursor, "CharPosture", _POSTURE_NONE)
                text.insertControlCharacter(cursor, PARAGRAPH_BREAK, False)
                n += len(long_form) + 1 + len("passim") + 1
            else:
                n += _para(text, cursor, f"{long_form}\t{pages_str}", tab_stops=dots)
    return n
