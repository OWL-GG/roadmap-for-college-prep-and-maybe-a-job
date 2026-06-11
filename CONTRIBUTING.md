# Contributing to Technical Mastery OS

Thanks for your interest in contributing! Here's how you can help.

## Getting Started

1. **Fork** the repository
2. **Clone** your fork locally:
   ```bash
   git clone https://github.com/YOUR-USERNAME/TechMastery-OS.git
   ```
3. **Run locally**:
   ```bash
   python -m http.server 4500
   ```
   Then open `http://localhost:4500`

## How to Contribute

### Reporting Bugs
- Open an [issue](../../issues) with a clear description
- Include steps to reproduce, expected vs actual behavior
- Mention your browser and OS

### Suggesting Features
- Open an issue with the `enhancement` label
- Describe the feature and why it would be useful

### Submitting Changes
1. Create a new branch: `git checkout -b feature/your-feature`
2. Make your changes
3. Test locally to ensure nothing breaks
4. Commit with a clear message: `git commit -m "Add: description of change"`
5. Push and open a Pull Request

## Guidelines

- Keep the interface **minimalist and dark** — match the existing design
- Don't add heavy dependencies — this is a static PWA
- Test on both desktop and mobile browsers
- Maintain accessibility (ARIA labels, keyboard navigation)

## Code Style

- Use vanilla HTML, CSS, and JavaScript (ES modules)
- Follow existing naming conventions
- Keep JSON data files clean and valid
