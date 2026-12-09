import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'Hoopoe',
  tagline: 'Self-hosted personal accounting. Your bank data never leaves your network.',
  favicon: 'img/logo.png',

  url: 'https://gekkotron.github.io',
  baseUrl: '/Hoopoe/',

  organizationName: 'Gekkotron',
  projectName: 'Hoopoe',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  markdown: {
    hooks: {
      // Docusaurus v4-style hooks. Broken markdown links still just warn;
      // missing images downgrade to warn so builds don't fail on the
      // English screenshot slots before they've been re-shot (see
      // docs/dev/walkthrough-screenshots.md — the `/img/walkthroughs/en/`
      // tree is populated by the Playwright suite with WALKTHROUGH_LANG=en).
      onBrokenMarkdownLinks: 'warn',
      onBrokenMarkdownImages: 'warn',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'fr'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          path: '../docs',
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          editUrl: ({ docPath }) =>
            `https://github.com/Gekkotron/Hoopoe/edit/main/docs/${docPath}`,
          exclude: [
            '**/_*.{js,jsx,ts,tsx,md,mdx}',
            '**/_*/**',
            '**/*.test.{js,jsx,ts,tsx}',
            '**/__tests__/**',
            'superpowers/**',
          ],
        },
        blog: {
          showReadingTime: true,
          blogTitle: 'Hoopoe blog',
          blogDescription: 'Release notes and news',
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: 'img/logo.png',
    // Dark-first, to mirror the app (frontend/src/index.css: color-scheme: dark).
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'Hoopoe',
      logo: {
        alt: 'Hoopoe logo',
        src: 'img/logo.png',
      },
      items: [
        { to: '/docs/users/getting-started', label: 'Docs', position: 'left' },
        { to: '/blog', label: 'Blog', position: 'left' },
        // The demo is a standalone Vite bundle merged into the Pages
        // artifact under /demo/ (see .github/workflows/docs.yml). The
        // `pathname://` prefix tells Docusaurus not to route this
        // through its own SPA router, so the link falls through to a
        // full document load and the demo bundle boots on its own.
        { href: 'pathname:///Hoopoe/demo/', label: 'Live demo', position: 'left' },
        { type: 'localeDropdown', position: 'right' },
        {
          href: 'https://github.com/Gekkotron/Hoopoe',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            { label: 'Getting started', to: '/docs/users/getting-started' },
            { label: 'Importing', to: '/docs/users/importing' },
            { label: 'API reference', to: '/docs/reference/api-endpoints' },
          ],
        },
        {
          title: 'Community',
          items: [
            { label: 'Issues', href: 'https://github.com/Gekkotron/Hoopoe/issues' },
            { label: 'Sponsor', href: 'https://github.com/sponsors/Gekkotron' },
          ],
        },
        {
          title: 'More',
          items: [
            { label: 'GitHub', href: 'https://github.com/Gekkotron/Hoopoe' },
            { label: 'Blog', to: '/blog' },
          ],
        },
      ],
      copyright: `Hoopoe. Built by Gekkotron. MIT licensed.`,
    },
    prism: {
      // Light — subtle; Dark — Nord/Oceanic-style tones that read well on the
      // ink-900 code-block background.
      theme: prismThemes.oneLight,
      darkTheme: prismThemes.oneDark,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
