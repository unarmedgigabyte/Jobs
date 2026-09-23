# 022: ATS-Optimized Vector PDF Export with Customizable Filename

**What to build:**
Implement an ATS-compliant vector PDF export engine for the tailored resume. Produce clean, selectable text with zero rasterization artifacts and ATS-friendly metadata tags. Provide a "Download PDF" action bar featuring a filename template selector dropdown (e.g., `[Name] - [Company] - [Job Title].pdf`, `[Name] - [Job Title] - Resume.pdf`) paired with an inline manual text input for custom filename edits.

**Blocked by:** Ticket 020 (Resume Profile Switcher & WYSIWYG Paper Document Canvas)

**Status:** ready-for-agent

- [ ] Build vector PDF generator with ATS-compliant typography, margins, and selectable text streams
- [ ] Add PDF metadata tags for ATS parser compatibility
- [ ] Build filename template selector dropdown with popular standard naming patterns
- [ ] Add inline manual input field for direct filename customization before download
- [ ] Trigger instant browser client download of the generated PDF
