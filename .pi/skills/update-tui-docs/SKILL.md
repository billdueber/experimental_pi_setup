---
name: update-tui-docs
description: Update documentation for installed packages, tools, extensions, and skills
---


# Update TUI docs

Create a document at docs/tui-docs.md.

There should be one section for each of the following:
 - pacakges listed as "enabled" in template/agent/packages.yaml
 - extension in template/agent/extensions
 - skills in template/agent/skills

Use `yq` to deal with any yaml files and jq for json files.

Note: do not look for extensions or skills other than where I've indicated. This is not about installed skills or packages, 
but about those listed in the locations given.

DO NOT INCLUDE a package or extension if it doesn't expose a slash command, hotkey, or tool
that can be invoked by the user.

Each section will have:
 - A title (heading 2) that is the name of a package, extension, or skill
 - A brief explanation of what its purpose is
 - A table listing every slash command, tool, or skill supplied, how to invoke it, and what it does
   - if one of these supports a hot key, list it

For packages listed in tmeplate/agent/packages, you will likely need to go to the pi.dev package page for
it, and perhaps on to its github repo if you don't have enough information.


