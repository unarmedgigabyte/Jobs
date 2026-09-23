# 021: AI Resume Tailoring (Google X-Y-Z) & Inline Custom Instruction Bar

**What to build:**
Implement the AI CV tailoring engine directly on the split-screen workspace. When clicking "Change CV with AI", the engine analyzes missing job keywords and rewrites bullet points to match the job requirements using the Google X-Y-Z formula (`Accomplished [X] as measured by [Y] by doing [Z]`), rendering green visual diff highlights on the paper canvas. Provide an inline custom prompt instruction bar above the canvas for user tweaks. Implement the hybrid LLM quota: 5 free monthly calls on Claude Haiku (platform key) plus a BYOK settings modal supporting encrypted Claude, OpenAI, and Gemini API keys.

**Blocked by:** Ticket 020 (Resume Profile Switcher & WYSIWYG Paper Document Canvas)

**Status:** ready-for-agent

- [ ] Build AI tailoring route executing Google X-Y-Z formula and ATS keyword injection
- [ ] Render visual green highlight badges on the paper canvas for modified/added text
- [ ] Add inline custom prompt instruction input bar above the resume canvas
- [ ] Enforce 5 free calls/month quota per user tracking `tailoring_calls_used`
- [ ] Build BYOK Settings modal with encrypted API key storage (Claude, OpenAI, Gemini) and Google AI Studio guide link
