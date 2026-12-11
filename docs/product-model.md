Here’s the clean product model behind what you’ve built:

**One workspace = one product.** It contains one community and one or more waitlists. That’s the unit a founder manages.

**The two surfaces**
- **Waitlist** = acquisition. Public signup page, double opt-in, referral position, rewards.
- **Community** = retention. Always exists, but starts as a private, read-only board where confirmed members only see owner posts and updates.

**The journey**
1. Founder creates the workspace.
2. Community is created automatically in **Pre-launch** state.
3. Waitlists collect signups. Confirming an email creates a waitlist subscriber.
4. Join setting decides whether that subscriber becomes a community member immediately or waits for approval.
5. Founder launches the community as public or private; member posting turns on. In Collect a public board is visible to waitlist subscribers only; in Live it is open to everyone.
6. Everything after that is normal community use.

**Join settings, clearly**

| Setting | What happens after email confirmation | Welcome email |
|---|---|---|
| **Join automatically** *(default)* | Member immediately | On confirmation |
| **Review each request** | Sits pending until approved | On approval |
| *Waitlist not linked* | Waitlist-only, no community membership | No community welcome |

Waitlist join settings control **membership timing**. Community launch controls **whether the board is private or public and whether members can post**. They are separate decisions. A public board is scoped to waitlist subscribers in Collect, then opens to everyone in Live.

**The confusing part to fix**
You currently have two “launch” concepts:
- **Launch community** — launches the board as public or private and turns member posting on. Public is waitlist-only in Collect and open to everyone in Live.
- **Go live** — moves the workspace from Collect to Live, opens a public community to everyone and adds founding badges. Waitlists keep collecting signups.

These are separate decisions and should stay clearly separated in the UI and docs.

Simplified labels:
- Community status: **Pre-launch → Launched**
- Access: **Private / Public**, with the audience explained per stage
- Join options: **Join automatically / Review each request**

The waitlist flow itself works end to end and is covered by the E2E test. The product is coherent once “member joining” and “community launch” are presented as the two independent switches they actually are.
