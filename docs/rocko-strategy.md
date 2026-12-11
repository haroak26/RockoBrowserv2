# Improving Rocko: Strategy Notes

Rocko should not compete with ChatGPT on general chat. Compete on continuity, execution, and trust: ChatGPT answers; Rocko should finish work.

## The wedge

- **Projects that actually think:** index uploaded files and notes into retrieval, auto-summarize them, and attach the right project context to every chat. Today projects are storage; make them memory.
- **Routines that execute, not remind:** a server-side scheduler that runs the prompt, uses tools/search, produces an artifact, and delivers it. Add approval steps for risky actions.
- **Adaptive UI as an action layer:** generated dashboards should have buttons, filters, and editable cells that trigger real work, not just display data.
- **Outcome-first onboarding:** ask “What do you want done?” and then let Rocko create the project, context, routine, and first result. Skip the blank chat.

## The moat

- **Compounding context:** a personal and team knowledge graph that remembers decisions, people, preferences, and prior outputs across chats. The longer you use it, the better it gets.
- **Transparent usefulness:** show what Rocko did, what it used, confidence, and cost. Turn the Utility Protocol into a visible “why this answer is worth it” layer.
- **Privacy-first execution:** local-first data, explicit tool permissions, and private workspaces. This is a real differentiator for teams and sensitive work.
- **Verification:** a second pass that checks claims, sources, and calculations before delivery. Trust beats raw eloquence.

## Product gaps to close now

1. Persist projects and routines on the server, not just localStorage.
2. Feed project files into chat prompts with citations.
3. Ship a routine runner with schedules, logs, and output history.
4. Add integrations that let Rocko act: email, calendar, GitHub, Notion, Slack.
5. Make adaptive UI interactive and exportable.
6. Build “resume where I left off” and cross-device continuity.

## Positioning

“Rocko is the AI that remembers your work and finishes it.” Not a chatbot with features, but an execution layer with memory.

Measure success by completed outcomes per week, not messages sent.

## Next step

Turn this into a concrete 90-day roadmap mapped to the current codebase.
