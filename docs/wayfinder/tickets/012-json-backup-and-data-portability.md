# 012: 1-Click Single-File JSON Backup & Data Portability

**What to build:**
A full data export and restoration utility that serializes all local resume profiles, tailored CV variations, CRM application records, and search preferences into a single portable `.json` file (`exportBackupArchive` / `importBackupArchive`). Includes a modal dialog with 1-click download and drag-and-drop / file-picker restore functionality.

**Blocked by:** Ticket 009 (Multi-Resume Profile Manager), Ticket 011 (Application CRM Pipeline Tracker)

**Status:** completed

- [x] Archive generator serializes all profiles, applications, and search settings into structured versioned JSON
- [x] 1-Click "Download Backup Archive" triggers immediate browser file download
- [x] Import utility parses and validates uploaded JSON files with robust error reporting
- [x] Successful restoration repopulates local storage and updates active CV selection in real time
- [x] Modal dialog accessible from job board header with clear instructions and dismiss controls
