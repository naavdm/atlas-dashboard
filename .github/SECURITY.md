# Reporting a security issue

If you suspect that another device can see your data, a key was exposed or a download was altered, **keep the details private**. Do not include them in a public issue, pull request or discussion.

1. Open the repository’s [Security tab](https://github.com/naavdm/atlas-dashboard/security). If **Report a vulnerability** is available, use it to start a private report.
2. If the button is missing, [request a private contact channel](https://github.com/naavdm/atlas-dashboard/issues/new?template=3-contact.yml). That request is **public**. Keep the fixed title and include no details. Wait for a maintainer to establish a private channel.
3. In the private report, give the version, installation type, likely impact and minimal steps using invented data. Explain what you expected the access boundary to be. Omit real credentials, personal information, private hostnames and complete archives even in private.

Only test on systems and disposable workspaces you control. If a credential was exposed, revoke or rotate it at the provider. For unexpected device access, remove that device on the host and stop sharing until you understand what happened. If a download fails verification, do not run it.

## Scope

Reports about the application, packages, update and recovery behavior, integrations or Atlas Host are welcome. State the affected release. The current candidate is **0.2.0-rc.4**. There is no guaranteed response time or backport schedule.

For ordinary setup questions and reproducible bugs, see [support](SUPPORT.md). For trust boundaries, see [privacy and limits](PRIVACY.md).
