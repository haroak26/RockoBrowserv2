import os
import re


class SkillError(Exception):
    pass


_NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
_FORBIDDEN = ("anthropic", "claude")

DEFAULT_SKILLS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "skills")


def parse_skill(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    if not text.startswith("---"):
        raise SkillError(f"{path}: missing frontmatter")
    lines = text.splitlines()
    end = None
    for i, line in enumerate(lines[1:], start=1):
        if line.strip() == "---":
            end = i
            break
    if end is None:
        raise SkillError(f"{path}: unterminated frontmatter")
    meta = {}
    for line in lines[1:end]:
        if not line.strip() or line.startswith((" ", "\t")) or ":" not in line:
            continue
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip().strip('"').strip("'")
    name = meta.get("name", "")
    description = meta.get("description", "")
    if not _NAME_RE.match(name) or len(name) > 64 or any(w in name for w in _FORBIDDEN):
        raise SkillError(f"{path}: invalid name '{name}'")
    folder = os.path.basename(os.path.dirname(path))
    if name != folder:
        raise SkillError(f"{path}: name '{name}' must match folder '{folder}'")
    if not description or len(description) > 1024 or "<" in description or ">" in description:
        raise SkillError(f"{path}: invalid description (must be 1-1024 chars, no angle brackets)")
    body = "\n".join(lines[end + 1 :]).strip()
    return {"name": name, "description": description, "body": body, "path": path}


def scan(skills_dir=None):
    skills_dir = skills_dir or DEFAULT_SKILLS_DIR
    if not os.path.isdir(skills_dir):
        raise SkillError(f"missing skills dir: {skills_dir}")
    found = {}
    for entry in sorted(os.listdir(skills_dir)):
        path = os.path.join(skills_dir, entry, "SKILL.md")
        if not os.path.isfile(path):
            continue
        skill = parse_skill(path)
        found[skill["name"]] = skill
    if not found:
        raise SkillError(f"no skills found in {skills_dir}")
    return found


def catalog_text(skills):
    return "\n".join(f"- {name}: {skill['description']}" for name, skill in skills.items())
