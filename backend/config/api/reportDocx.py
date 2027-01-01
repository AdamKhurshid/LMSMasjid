"""
Builds the .docx report files downloaded from the teacher portal.

Layout follows Report_Template.pdf (Al-Hidaya Learning / Quran Hifdh Report
Card): title block, Student / Teacher table, Grading System legend, and the
three-trimester Grade + Comments table. Both reports add a "Progress" section
listing the continuous surah and page ranges memorized and reviewed.
"""

import io

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

from .models import (Assignment, Attendance_Log, Class, Log, QuranRange,
                     Report_Card, User)
from .resolvePages import resolvePages

DOCX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

# Template palette
TITLE_BLUE = RGBColor(0x3C, 0x78, 0xD8)
LABEL_FILL = "EFEFEF"
LEGEND_FILL = "C9DAF8"
SUBHEAD_FILL = "FFF2CC"
FONT = "Arial"

MEMORIZATION, REVIEW = 1, 2  # QuranRange.log_type
PRESENT = 0                  # Log.attendance

SCORE_ROWS = [
    ("Behavior", "behavior_score"),
    ("Reading", "reading_score"),
    ("Revision", "review_score"),
    ("Memorization", "memorization_score"),
    ("Attendance", "attendance_score"),
]
GRADING_LEGEND = ["1= Unsatisfactory", "2= Needs improvement", "3= Satisfactory", "4= Good", "5= Excellent"]
TRIMESTER_TITLES = {1: "1st Trimester", 2: "2nd Trimester", 3: "3rd Trimester"}


# ---------------------------------------------------------------------------
# Data helpers
# ---------------------------------------------------------------------------

def full_name(user):
    if user is None:
        return ""
    name = f"{user.first_name} {user.last_name}".strip()
    return name or user.username


def teacher_and_level(classroom):
    """'Teacher A, Teacher B / Class name' for the Teacher Name / Level row."""
    if classroom is None:
        return ""
    ids = []
    for t in classroom.teachers or []:
        try:
            ids.append(int(t))
        except (TypeError, ValueError):
            continue
    teachers = {u.id: u for u in User.objects.filter(id__in=ids)}
    names = ", ".join(full_name(teachers[i]) for i in ids if i in teachers)
    level = classroom.class_name or classroom.program or ""
    return " / ".join(part for part in (names, level) if part)


def assignments_in_window(student_id, classroom_id, start_date, end_date):
    assignments = Assignment.objects.filter(student_id=student_id)
    if classroom_id is not None:
        assignments = assignments.filter(classroom_id=classroom_id)
    if start_date:
        assignments = assignments.filter(date_assigned__gte=start_date)
    if end_date:
        assignments = assignments.filter(date_assigned__lte=end_date)
    return assignments

def attendance_in_window(student_id, classroom_id, start_date, end_date):
    attendance = Attendance_Log.objects.filter(student_id=student_id)
    if classroom_id is not None:
        attendance = attendance.filter(classroom_id=classroom_id)
    if start_date:
        attendance = attendance.filter(date__gte=start_date)
    if end_date:
        attendance = attendance.filter(date__lte=end_date)
    return attendance


def logs_in_window(student_id, classroom_id, start_date, end_date):
    logs = Log.objects.filter(student_id=student_id)
    if classroom_id is not None:
        logs = logs.filter(logged_by_id=classroom_id)
    if start_date:
        logs = logs.filter(date__gte=start_date)
    if end_date:
        logs = logs.filter(date__lte=end_date)
    return logs


def compute_log_progress(logs):
    """Progress from the original Log-based report generator."""
    ranges = QuranRange.objects.filter(
        log__in=logs,
        passed=True,
        log_type__in=[MEMORIZATION, REVIEW],
    )
    by_type = {MEMORIZATION: [], REVIEW: []}
    for range_obj in ranges:
        by_type[range_obj.log_type].append(
            (range_obj.surah, range_obj.ayah_init, range_obj.ayah_final)
        )

    def summarize(items):
        return {
            "surahs": [
                resolvePages.formatSurahSpan(s)
                for s in resolvePages.mergeSurahRanges(items)
            ],
            "pages": [
                resolvePages.formatPageSpan(p)
                for p in resolvePages.mergePageRanges(items)
            ],
        }

    return {
        "memorized": summarize(by_type[MEMORIZATION]),
        "reviewed": summarize(by_type[REVIEW]),
    }


def compute_log_stats(logs):
    """Attendance and Quran totals from the original log-based reports."""
    present_days, absent_days = set(), set()
    for log in logs:
        (present_days if log.attendance == PRESENT else absent_days).add(log.date)

    present_logs = [log for log in logs if log.attendance == PRESENT]
    ranges = QuranRange.objects.filter(log__in=present_logs).select_related("log")

    ayahs = {MEMORIZATION: 0, REVIEW: 0}
    session_days = {MEMORIZATION: set(), REVIEW: set()}
    breakdown = {}
    for range_obj in ranges:
        count = abs(range_obj.ayah_final - range_obj.ayah_init) + 1
        if range_obj.log_type in ayahs:
            session_days[range_obj.log_type].add(range_obj.log.date)
            if range_obj.passed:
                ayahs[range_obj.log_type] += count
        row = breakdown.setdefault(
            range_obj.surah, {"surah": range_obj.surah, "ayahs": 0, "sessions": 0}
        )
        row["ayahs"] += count
        row["sessions"] += 1

    return {
        "total_sessions": len(present_days),
        "absent_days": len(absent_days - present_days),
        "total_ayahs_memorized": ayahs[MEMORIZATION],
        "total_ayahs_reviewed": ayahs[REVIEW],
        "memorization_sessions": len(session_days[MEMORIZATION]),
        "review_sessions": len(session_days[REVIEW]),
        "surah_breakdown": [breakdown[k] for k in sorted(breakdown)],
    }


def compute_progress(assignments):
    """
    Progress section data. Only ranges marked passed count as memorized /
    reviewed. Returns formatted strings ready to drop into the document.
    """
    ranges = QuranRange.objects.filter(assignment__in=assignments, passed=True,
                                       log_type__in=[MEMORIZATION, REVIEW])
    by_type = {MEMORIZATION: [], REVIEW: []}
    for r in ranges:
        by_type[r.log_type].append((r.surah, r.ayah_init, r.ayah_final))

    def summarize(items):
        return {
            "surahs": [resolvePages.formatSurahSpan(s) for s in resolvePages.mergeSurahRanges(items)],
            "pages": [resolvePages.formatPageSpan(p) for p in resolvePages.mergePageRanges(items)],
        }

    return {"memorized": summarize(by_type[MEMORIZATION]), "reviewed": summarize(by_type[REVIEW])}


def compute_stats(assignments, attendance):
    """Mirrors computeStats() in the teacher portal's ReportGenerator.

    Sessions come from assignments; absence data comes from the separate
    Attendance_Log records for the same window.
    """
    session_dates = {a.date_assigned for a in assignments}
    present_dates = {log.date for log in attendance if log.status == "Present"}
    absent_dates = {
        log.date for log in attendance if log.status == "Absent"
    } - present_dates

    ranges = QuranRange.objects.filter(
        assignment__in=assignments, log_type__in=[MEMORIZATION, REVIEW]
    ).select_related("assignment")

    ayahs = {MEMORIZATION: 0, REVIEW: 0}
    session_days = {MEMORIZATION: set(), REVIEW: set()}
    breakdown = {}
    for r in ranges:
        count = abs(r.ayah_final - r.ayah_init) + 1
        if r.log_type in ayahs:
            session_days[r.log_type].add(r.assignment.date_assigned)
            if r.passed:
                ayahs[r.log_type] += count
        row = breakdown.setdefault(r.surah, {"surah": r.surah, "ayahs": 0, "sessions": 0})
        row["ayahs"] += count
        row["sessions"] += 1

    return {
        "total_sessions": len(session_dates | present_dates),
        "absent_days": len(absent_dates),
        "total_ayahs_memorized": ayahs[MEMORIZATION],
        "total_ayahs_reviewed": ayahs[REVIEW],
        "memorization_sessions": len(session_days[MEMORIZATION]),
        "review_sessions": len(session_days[REVIEW]),
        "surah_breakdown": [breakdown[k] for k in sorted(breakdown)],
    }


def trimester_cards(report_card):
    """
    One card per trimester column: the given card for its own trimester, and
    the latest saved card (same student + class) for the other two.
    """
    cards = {report_card.trimester: report_card}
    others = (Report_Card.objects
              .filter(student_id=report_card.student_id, classroom_id=report_card.classroom_id)
              .exclude(trimester=report_card.trimester)
              .order_by("-date", "-id"))
    for card in others:
        cards.setdefault(card.trimester, card)
    return cards


# ---------------------------------------------------------------------------
# docx formatting helpers
# ---------------------------------------------------------------------------

def _shade(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tc_pr.append(shd)


def _write(cell, text, bold=False, size=10, align=None, fill=None, color=None):
    cell.text = ""
    para = cell.paragraphs[0]
    para.paragraph_format.space_before = Pt(3)
    para.paragraph_format.space_after = Pt(3)
    if align is not None:
        para.alignment = align
    lines = str(text).split("\n") if text else [""]
    for i, line in enumerate(lines):
        run = para.add_run(line)
        run.bold = bold
        run.font.size = Pt(size)
        if color is not None:
            run.font.color.rgb = color
        if i < len(lines) - 1:
            run.add_break()
    if fill:
        _shade(cell, fill)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def _col_widths(table, widths):
    table.autofit = False
    grid = table._tbl.tblGrid
    for col, width in zip(grid.findall(qn("w:gridCol")), widths):
        col.set(qn("w:w"), str(int(width.twips)))
    for row in table.rows:
        for cell, width in zip(row.cells, widths):
            cell.width = width


def _add_table(doc, rows, cols):
    """Table with explicit single-line borders (matches the template grid)."""
    table = doc.add_table(rows=rows, cols=cols)
    table.style = "Table Grid"
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "8")
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), "000000")
        borders.append(el)
    tbl_pr.append(borders)
    return table


def _new_document():
    doc = Document()
    section = doc.sections[0]
    # Template is US Letter, landscape.
    section.orientation = WD_ORIENT.LANDSCAPE
    section.page_width, section.page_height = Inches(11), Inches(8.5)
    for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
        setattr(section, side, Inches(0.6))

    normal = doc.styles["Normal"]
    normal.font.name = FONT
    normal.font.size = Pt(10)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    return doc


def _title_block(doc, subtitle):
    para = doc.add_paragraph()
    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    para.paragraph_format.space_after = Pt(2)
    run = para.add_run("Al-Hidaya Learning")
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = TITLE_BLUE

    para = doc.add_paragraph()
    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    para.add_run(subtitle).font.size = Pt(14)


def _identity_table(doc, student_name, teacher_level, extra_rows=()):
    rows = [("Student Name", student_name), ("Teacher Name / Level", teacher_level), *extra_rows]
    table = _add_table(doc, len(rows), 2)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    for row, (label, value) in zip(table.rows, rows):
        _write(row.cells[0], label, fill=LABEL_FILL, size=11)
        _write(row.cells[1], value, size=11)
    _col_widths(table, [Inches(2.4), Inches(4.2)])
    doc.add_paragraph()


def _grading_legend(doc):
    table = _add_table(doc, 2, len(GRADING_LEGEND))
    header = table.rows[0].cells[0].merge(table.rows[0].cells[-1])
    _write(header, "Grading System", fill=LEGEND_FILL, size=11)
    for cell, text in zip(table.rows[1].cells, GRADING_LEGEND):
        _write(cell, text, size=11)
    _col_widths(table, [Inches(2.0), Inches(2.2), Inches(1.8), Inches(1.6), Inches(2.2)])
    doc.add_paragraph()


def _trimester_table(doc, cards):
    # 2 header rows + one per score; col 0 = labels, then (Grade, Comments) x 3
    table = _add_table(doc, 2 + len(SCORE_ROWS), 7)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    corner = table.cell(0, 0).merge(table.cell(1, 0))
    _write(corner, "", fill=LABEL_FILL)

    for t in (1, 2, 3):
        g, c = 1 + (t - 1) * 2, 2 + (t - 1) * 2
        _write(table.cell(0, g).merge(table.cell(0, c)), TRIMESTER_TITLES[t],
               align=WD_ALIGN_PARAGRAPH.CENTER, fill=LABEL_FILL, size=11)
        _write(table.cell(1, g), "Grade", fill=SUBHEAD_FILL, size=11)
        _write(table.cell(1, c), "Comments", fill=SUBHEAD_FILL, size=11)

        card = cards.get(t)
        for i, (_, key) in enumerate(SCORE_ROWS):
            value = getattr(card, key) if card else ""
            _write(table.cell(2 + i, g), value, align=WD_ALIGN_PARAGRAPH.CENTER, size=11)

        # One comments cell spanning all score rows, as in the template.
        comments = table.cell(2, c).merge(table.cell(1 + len(SCORE_ROWS), c))
        _write(comments, (card.comments if card else "") or "", size=9)
        comments.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP

    for i, (label, _) in enumerate(SCORE_ROWS):
        _write(table.cell(2 + i, 0), label, fill=LABEL_FILL, size=11)
        table.rows[2 + i].height = Inches(0.5)

    _col_widths(table, [Inches(1.3), Inches(0.7), Inches(2.0),
                        Inches(0.7), Inches(2.0), Inches(0.7), Inches(2.0)])
    doc.add_paragraph()


def _section_heading(doc, text):
    para = doc.add_paragraph()
    para.paragraph_format.space_before = Pt(6)
    para.paragraph_format.space_after = Pt(4)
    run = para.add_run(text)
    run.bold = True
    run.font.size = Pt(13)
    run.font.color.rgb = TITLE_BLUE


def _progress_section(doc, progress, period_text, title="Progress"):
    _section_heading(doc, title)
    if period_text:
        para = doc.add_paragraph()
        para.add_run(period_text).italic = True

    def join(items):
        return "\n".join(items) if items else "None recorded"

    table = _add_table(doc, 3, 3)
    _write(table.cell(0, 0), "", fill=LABEL_FILL)
    _write(table.cell(0, 1), "Surah Range", fill=SUBHEAD_FILL, size=11)
    _write(table.cell(0, 2), "Page Range", fill=SUBHEAD_FILL, size=11)
    for row, (label, key) in enumerate((("Memorized", "memorized"), ("Reviewed", "reviewed")), start=1):
        _write(table.cell(row, 0), label, fill=LABEL_FILL, size=11)
        _write(table.cell(row, 1), join(progress[key]["surahs"]), size=10)
        _write(table.cell(row, 2), join(progress[key]["pages"]), size=10)
        table.cell(row, 1).vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
        table.cell(row, 2).vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
    _col_widths(table, [Inches(1.6), Inches(4.6), Inches(3.2)])

    note = doc.add_paragraph()
    note.paragraph_format.space_before = Pt(4)
    run = note.add_run("Only passed memorization and review sessions are counted. "
                       "Pages refer to the standard 604-page Madani mushaf.")
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor(0x6B, 0x6B, 0x6B)


def _to_bytes(doc):
    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def _period(start_date, end_date):
    if start_date and end_date:
        return f"{start_date.isoformat()} to {end_date.isoformat()}"
    return ""


# ---------------------------------------------------------------------------
# Public builders
# ---------------------------------------------------------------------------

def build_trimester_report(report_card):
    """Returns (bytes, filename) for a saved report card."""
    student = report_card.student
    classroom = report_card.classroom

    doc = _new_document()
    _title_block(doc, "Quran Hifdh Report Card")
    _identity_table(doc, full_name(student), teacher_and_level(classroom))
    _grading_legend(doc)
    _trimester_table(doc, trimester_cards(report_card))

    if report_card.start_date and report_card.end_date:
        period = (f"{TRIMESTER_TITLES[report_card.trimester]}: "
                  f"{_period(report_card.start_date, report_card.end_date)}")
        hybrid = classroom.is_assignment_based and classroom.is_log_based
        if classroom.is_assignment_based:
            assignments = assignments_in_window(
                student.id, classroom.class_id,
                report_card.start_date, report_card.end_date,
            )
            _progress_section(
                doc,
                compute_progress(assignments),
                period,
                title="Assignment Progress" if hybrid else "Progress",
            )
        if classroom.is_log_based:
            logs = logs_in_window(
                student.id, classroom.class_id,
                report_card.start_date, report_card.end_date,
            )
            _progress_section(
                doc,
                compute_log_progress(logs),
                period,
                title="Log Progress" if hybrid else "Progress",
            )
    else:
        _section_heading(doc, "Progress")
        doc.add_paragraph("No trimester date range was saved with this report card, "
                          "so progress could not be calculated.")

    filename = (f"{full_name(student) or 'Student'} - "
                f"Trimester {report_card.trimester} Report ({report_card.date.isoformat()}).docx")
    return _to_bytes(doc), filename


def build_custom_range_report(student, classroom, start_date, end_date):
    """Returns (bytes, filename) for an ad-hoc date range."""
    class_id = classroom.class_id if classroom else None
    period = _period(start_date, end_date)
    hybrid = bool(
        classroom and classroom.is_assignment_based and classroom.is_log_based
    )

    doc = _new_document()
    _title_block(doc, "Quran Progress Summary")
    _identity_table(doc, full_name(student), teacher_and_level(classroom),
                    extra_rows=[("Date Range", period)])

    def add_section(stats, progress, label=None):
        summary_title = f"{label} Summary" if label else "Summary"
        _section_heading(doc, summary_title)
        table = _add_table(doc, 2, 4)
        summary = [
            ("Sessions", stats["total_sessions"]),
            ("Absent Days", stats["absent_days"]),
            ("Ayahs Memorized", f'{stats["total_ayahs_memorized"]} ({stats["memorization_sessions"]} sessions)'),
            ("Ayahs Reviewed", f'{stats["total_ayahs_reviewed"]} ({stats["review_sessions"]} sessions)'),
        ]
        for i, (summary_label, value) in enumerate(summary):
            _write(table.cell(0, i), summary_label, fill=SUBHEAD_FILL, size=11,
                   align=WD_ALIGN_PARAGRAPH.CENTER)
            _write(table.cell(1, i), value, size=11, align=WD_ALIGN_PARAGRAPH.CENTER)
        doc.add_paragraph()

        progress_title = f"{label} Progress" if label else "Progress"
        _progress_section(doc, progress, "", title=progress_title)

        if stats["surah_breakdown"]:
            doc.add_paragraph()
            breakdown_title = f"{label} Surah Breakdown" if label else "Surah Breakdown"
            _section_heading(doc, breakdown_title)
            table = _add_table(doc, 1 + len(stats["surah_breakdown"]), 3)
            for i, column_label in enumerate(("Surah", "Sessions", "Ayahs Logged")):
                _write(table.cell(0, i), column_label, fill=SUBHEAD_FILL, size=11)
            for r, row in enumerate(stats["surah_breakdown"], start=1):
                _write(table.cell(r, 0), resolvePages.surahName(row["surah"]), fill=LABEL_FILL)
                _write(table.cell(r, 1), row["sessions"])
                _write(table.cell(r, 2), row["ayahs"])

    if classroom is None or classroom.is_assignment_based:
        assignments = list(assignments_in_window(
            student.id, class_id, start_date, end_date
        ))
        attendance = list(attendance_in_window(
            student.id, class_id, start_date, end_date
        ))
        add_section(
            compute_stats(assignments, attendance),
            compute_progress(assignments),
            label="Assignment" if hybrid else None,
        )

    if classroom is not None and classroom.is_log_based:
        logs = list(logs_in_window(student.id, class_id, start_date, end_date))
        add_section(
            compute_log_stats(logs),
            compute_log_progress(logs),
            label="Log" if hybrid else None,
        )

    filename = f"{full_name(student) or 'Student'} - Progress {start_date.isoformat()} to {end_date.isoformat()}.docx"
    return _to_bytes(doc), filename
