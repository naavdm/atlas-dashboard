# Atlas branding

The [MIT License](LICENSE) covers the Atlas Dashboard code and documentation. The Atlas and Atlas Dashboard names, ATLAS wordmark and application icon are reserved separately. No trademark rights are granted under the software license.

You may display the bundled artwork when running Atlas Dashboard and pass it along with an unchanged copy of this release, including this notice. You may refer to Atlas Dashboard by name to identify the project or describe the origin of a fork.

For your own distribution of a modified dashboard, use your own product name, wordmark and icon. Use of the Atlas branding to identify another product or imply endorsement requires separate permission. These terms apply to the branding only. They do not limit your rights to the code under MIT.

## Replacing the artwork

Replace these files in the source tree before running `npm run build`. Keeping the filenames and view boxes lets the existing layout and asset URLs work without changes.

| Asset | Source file | SVG view box |
| --- | --- | --- |
| Wordmark | `public/atlas/brand/atlas-wordmark.svg` | `0 0 390 60` |
| Application icon | `public/atlas/icon.svg` | `0 0 40 40` |

The Linux archive contains the corresponding files under `dist/web/`. Update the page title, accessible labels and visible product name in your fork. Retain the copyright and license notices for the software you redistribute.
