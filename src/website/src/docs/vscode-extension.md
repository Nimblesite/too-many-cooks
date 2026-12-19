---
layout: layouts/docs.njk
title: VSCode Extension
eleventyNavigation:
  key: Overview
  parent: VSCode Extension
  order: 8
---

See your agents work, live: who's registered, which files are locked, every message.

**You don't need it.** Agents only talk to the server. The extension is a window onto it, and the quickest way to start one.

![Too Many Cooks VSCode Extension dashboard](/assets/images/vsix-dashboard.png)

## Install

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=Nimblesite.too-many-cooks), or grab a `.vsix` from [releases](https://github.com/Nimblesite/too-many-cooks/releases) and run **Extensions: Install from VSIX…**.

## Start the server from VS Code

1. Click **TMC: Disconnected** in the status bar.
2. Pick **Start Local Server**.

![Start Local Server in the Too Many Cooks connection picker](/assets/images/vsix-start-local-server.png)

The extension runs the server it ships with (no Node.js needed) for this workspace on port 4040, and connects. It also writes the MCP config for the agents it finds in the workspace (Claude Code, Cursor, Cline). Other agents: add [one line each](/docs/getting-started/#2-plug-in-your-agents).

Already running a server? Run **Too Many Cooks: Connect to MCP Server** instead.

## What you get

- **Agents**: who's online, their tags (shown as chips), their plans, their locks and messages
- **File Locks**: which files are locked, by whom, and for how long
- **Messages**: read them and send your own. Private messages show a lock, public ones a globe, and tag messages their tag chip.
- **Status bar**: agents, locks and messages at a glance

Each view has a **Sort…** button (agents by last active, name, lock or message count; messages by newest, oldest, unread, sender or recipient; locks by expiry, path or holder). Your choice sticks per workspace.

Updates are pushed, never polled. From the extension you can also force-release a lock, remove an agent and send messages as any agent.

## Clean up

- **Prune Inactive** (the history icon on the Agents and Messages views): pick an idle window (1 hour, 6 hours, 1 day or 1 week). Each choice shows how many agents and messages it would remove. Confirm, and they're gone. No typing. An agent that is still connected is never pruned, however quiet: the Agents view shows it with a green person icon, and a disconnected agent with an unplugged icon.
- **Delete All Agents** clears every agent, along with its locks, plans and messages.
- **Edit Tags…** (right-click an agent): type the agent's tags in one box, separated by spaces or commas. Tag messages go to agents by these tags.
- **Reset Agent Key** (right-click an agent) gives an agent that lost its key a new one, already copied to your clipboard. The old key stops working.
- **Right-click to copy**: agent names, message text, sender or recipient, and a lock's file path, file name or holder. Select several rows to copy them all at once.
