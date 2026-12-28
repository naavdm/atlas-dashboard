# What stays on your computer?

You can plan a day, track a project and build widgets without signing in to Atlas or connecting a provider. The choices below change where data goes and who can see it.

| Choice | Where the work lives | What to watch for |
| --- | --- | --- |
| Standalone desktop | The current operating system profile | Someone with access to your account, files or backups may be able to read them. |
| Linux browser launcher | A local data folder plus your browser profile | The loopback server has no login. Other local users or processes may reach it. Never forward its port. |
| Atlas Host | A separate workspace on your chosen computer | Every approved device has full access, including edits. Use only your own trusted devices. |
| Connected app or browser | Shared records on the host, some preferences on the device | The host supplies the interface. Only connect to a machine you control. Unsaved edits are at risk if you close an offline window. |

## When Atlas talks to other services

- **Integrations.** Connected sources can make outbound requests when used or refreshed. Local readers can process files, paths, session data and project names. Start with the narrowest folder and permissions you need. Treat private calendar links like passwords. Read-only imports create local copies. Completing a local copy leaves the original alone.
- **Assistant.** Local shortcuts work offline. Setting up an external model, sending work to an agent, enabling voice or sharing a screenshot can send content outside Atlas and incur charges. Check what is included and which provider receives it. An agent may have its own permissions to change files or use tools. [Assistant controls](../docs/agent-feeds.md#atlas-assistant)
- **Wearables.** Treat readings, exports and sync files as personal data. Sources vary by device. A file import is a snapshot. Check the [wearable guide](../docs/wearables.md) before connecting.
- **Tailscale.** During setup, discovery checks eligible devices on your account for an Atlas Host. Approve only a request you recognize with matching six-digit codes. Revoke lost devices on the host. A device can retain information it already received. [Manage access](../desktop/CONNECTED.md)

Connected mode does not merge separate workspaces or automatically collect your laptop’s coding logs. **Quick Note**, appearance and pinned layouts are device-specific. A disconnected window must reconnect before a shared save is confirmed.

## Files to protect

| Installation | Include in a private backup |
| --- | --- |
| Windows desktop | `%APPDATA%\Atlas Dashboard\` |
| Linux desktop | `$XDG_CONFIG_HOME/Atlas Dashboard/` or `~/.config/Atlas Dashboard/` |
| Linux browser | `~/.atlas-local` plus the original browser profile and origin |
| Host | Its independent shared data and device registry. See [desktop](../desktop/CONNECTED.md) or [Linux service](../host/README.md) instructions. |

Workspace files and local upgrade copies can contain readable personal data. Protect them with operating system access controls and disk encryption where available. Desktop can retain supported credentials in the OS vault when you choose. Other tools and providers can have their own files outside the profile.

**Moving machines?** Make a password-protected portable export. Keep the password separately. It cannot be reset. Provider credentials, source caches and device preferences do not all travel with the export. For rollback, retain a complete closed copy and the matching installer. [Backup and recovery](../docs/recovery.md)

## Reading the numbers

Missing records, incomplete calendars and disconnected readers can change totals and forecasts. A cost estimate or equivalent API price is separate from your provider bill. Check the source, last successful reading and coverage before making decisions.

[Report a security concern privately](SECURITY.md) · [Get help safely](SUPPORT.md) · [Back to Atlas](README.md)
