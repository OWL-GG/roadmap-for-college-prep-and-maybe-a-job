# Long-Term Technical Operating System

## 1. Upgraded Roadmap Architecture

The app now treats roadmaps as tracks instead of one monolithic list.

- `data/roadmap.json` remains the Full Stack Development track.
- `data/tracks/ai-ml.json` adds AI / ML Engineering.
- `data/tracks/cybersecurity.json` adds Cybersecurity.
- `data/tracks/fitness.json` adds Fitness Consistency.
- `data/resources.json` stores verified resources, research items, trust rankings and concept links.

Each phase keeps the same contract:

- `id`
- `trackId`
- `groupId`
- `title`
- `summary`
- `difficulty`
- `technologies`
- `tags`
- `dependencies`
- `learn`
- `build`
- `validation`
- `resources`

## 2. Progressive Complexity

The UI exposes systems through three modes:

- Beginner: Today, Roadmap, Planner.
- Builder: Projects, Analytics, Graph, Fitness.
- Advanced: Resources, Research, specialization systems.

Functionality is not removed. Builder and Advanced sections are progressively folded so the app stays quiet for beginners.

## 3. AI / ML Roadmap

The AI / ML track is dependency-aware and moves through:

- Foundation: Python, Linux, Git, math and statistics.
- Data: NumPy, Pandas, cleaning and visualization.
- Machine Learning: supervised, unsupervised, features, metrics and scikit-learn.
- Deep Learning: neural networks, PyTorch, CNNs, RNNs and transformers.
- LLM Engineering: tokenization, embeddings, vector databases, RAG and fine-tuning concepts.
- MLOps: experiment tracking, Docker, inference, CI/CD and model monitoring.

Only high-trust resources are included: official docs, university resources and established AI education platforms.

## 4. Cybersecurity Roadmap

The cybersecurity track avoids fake hacker content and focuses on legal, practical learning:

- Linux, networking, TCP/IP, DNS and HTTP.
- Python automation for logs and safe checks.
- OWASP, authentication, hashing, encryption and secure coding.
- Web security with XSS, CSRF, SQL injection and JWT weaknesses.
- Tools: Wireshark, Burp Suite, Nmap and legal lab practice.
- Defensive security: logging, monitoring, hardening and threat modeling.
- Career tracks: web app security, SOC basics, cloud security and DevSecOps.

## 5. Resource Database

Resources now include:

- trust tier
- difficulty
- source type
- why the resource matters
- suggested use cases

This is designed for retention and practical filtering, not content hoarding.

## 6. Research System

The research system stores:

- saved papers/resources
- citations
- concept links
- beginner difficulty
- why-this-matters notes

Research entries should earn their place by improving understanding or decisions.

## 7. Graph Enhancement Plan

The graph uses the active track and phase dependencies instead of a hardcoded full-stack graph only.

Current improvements:

- active track overlay
- completed node states
- locked node states
- dependency lines derived from phase JSON
- cross-domain concept links in the graph context

Future improvements:

- keyboard roving focus inside graph nodes
- stable zoom controls with transform boundaries
- group toggles by track
- optional cross-domain overlay for Linux, Python, Docker and HTTP relationships

## 8. Future-Proof Migration Plan

Prepare for Next.js, TypeScript and Supabase/Firebase without migrating prematurely:

- Keep JSON contracts stable.
- Add TypeScript interfaces matching phase/resource/session schemas.
- Move pure modules first: analytics, search, storage and graph layout.
- Replace local storage adapter with Supabase/Firebase repository adapter.
- Convert roadmap cards into typed components.
- Move markdown notes into MDX/content collections only after the static version is stable.

## 9. Performance Checklist

- Keep active track rendering scoped.
- Avoid rendering all tracks on the roadmap by default.
- Keep graph nodes derived from visible phases.
- Cache computed analytics if session history grows large.
- Keep resource cards responsive and capped with scrollable code blocks.
- Avoid large body text extraction or client-heavy libraries unless justified.

## 10. Accessibility Checklist

- Preserve keyboard command palette.
- Keep visible focus states.
- Ensure graph canvas is focusable.
- Keep buttons labelled with text or aria labels.
- Maintain reduced motion support.
- Avoid relying on color alone for completion, locked and active states.

## 11. Minimalist UI Refinement Plan

- Prefer progressive disclosure over more widgets.
- Keep dashboards action-led.
- Use one primary action per panel.
- Use quiet metadata chips.
- Keep resources readable with stable card heights and no horizontal overflow.
- Avoid decorative animation, bright gradients and dopamine-heavy gamification.
