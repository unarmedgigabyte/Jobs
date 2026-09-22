# 006: Declarative Multi-Sector Registry & Regional Hub Filter UI

**What to build:**
A dynamic sector switcher (Aerospace, Automotive, Software) and regional Mexican hub filter pill bar on the main job board. Automatically maps job postings to their geographic clusters (Querétaro, Chihuahua, Mexicali/Tijuana, Sonora, Monterrey, CDMX & Central, Guanajuato) and enables filtering by sector, hub, ITAR export control restrictions, and active/closed posting status.

**Blocked by:** None (can start immediately)

**Status:** completed

- [x] Declarative sector configuration (`config/sectors.json`) defines sectors, regional clusters, and keywords
- [x] Job Board UI features interactive sector selector tabs that dynamically reload corresponding regional hub pills
- [x] Location string parser detects Mexican aerospace/manufacturing clusters and ITAR export-control requirements
- [x] Boolean filters for ITAR-only and Active-only listings operate seamlessly with the text search query
- [x] Zero matching roles state displays helpful guidance and cluster reset action
