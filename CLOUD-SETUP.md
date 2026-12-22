# Work on this repo from your phone

Claude Code, Codex and Google Antigravity can each run this repo on their own cloud machines. All three install the same tools with [.devcontainer/setup.sh](.devcontainer/setup.sh). Do each setup once; it then works on your phone, the web and the desktop.

## Claude Code

1. Open https://claude.ai/settings/claude-code and find **Cloud environments**.
2. Click **Add**. **Name:** `too-many-cooks`. **Repositories:** `Nimblesite/too-many-cooks`.
3. **Network access:** choose **Full**.
4. **Setup script:** paste this:

```bash
#!/bin/bash
# Runs .devcontainer/setup.sh from the cloned repo.
{ find / -maxdepth 6 \( -path /proc -o -path /sys \) -prune -o -path '*/.devcontainer/setup.sh' -print0 2>/dev/null || true; } | xargs -0 -r -n1 bash
```

5. Click **Add environment**.

**On your phone:** open the Claude app, choose **Code**, then pick the repo and the `too-many-cooks` environment, or open
https://claude.ai/code?repositories=Nimblesite/too-many-cooks&environment=too-many-cooks

## Codex

1. Open https://chatgpt.com/codex, choose **Work in** > **Cloud**, then **Select environment** > **Create environment**.
2. Select `Nimblesite/too-many-cooks` and click **Get started**.
3. Tell Codex: *Use `bash .devcontainer/setup.sh` as the install script and run it.*
4. Name it `too-many-cooks`, turn on **Allow unrestricted internet access**, save, then click **Publish**.

**On your phone:** open the ChatGPT app, choose **Codex**, then pick the `too-many-cooks` environment.

## Google Antigravity

Each new conversation runs the install command in [.agents/environment.json](.agents/environment.json), so there is no script to paste.

1. Open https://antigravity.google.com and create a project named `too-many-cooks`.
2. Under **Add Resource**, choose **GitHub**, approve access if asked, and select `Nimblesite/too-many-cooks`.

**On your phone:** open the Antigravity app, select **Remote**, then pick the `too-many-cooks` project.
