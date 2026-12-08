import { describe, it, expect, vi, beforeAll } from 'vitest';
import {
  extractVersionFromCommitMessage,
  getChangeLogSection,
  getNextVersionFromLabels,
  updateChangelogSection,
} from './change';
import { Change } from './types';
import { Config, defaultUserConfig } from './config';
import { GithubForge } from '../forges/github';
import { promises as fs } from 'fs';
import path from 'path';

const changes: Change[] = [
  {
    commitHash: '123',
    author: 'John Doe',
    labels: ['bug', 'ui'],
    title: 'Fix random UI bug',
    pullRequestNumber: 1337,
  },
  {
    commitHash: '456',
    author: 'Alice Wonderland',
    labels: ['feature'],
    title: 'Add new feature',
    pullRequestNumber: 1338,
  },
  {
    commitHash: '789',
    author: 'John Doe',
    labels: ['breaking'],
    title: 'Break everything',
    pullRequestNumber: 1339,
  },
  {
    commitHash: 'abc',
    author: 'Alice Wonderland',
    labels: ['bug'],
    title: 'Fix another bug',
  },
  {
    commitHash: 'def',
    author: 'Alice Wonderland',
    labels: [],
    title: 'Update README',
  },
  {
    commitHash: 'def',
    author: 'Alice Wonderland',
    labels: ['enhancement'],
    title: 'Update README',
  },
];

const changesWithMajor = changes;
const changesWithMinor = changes.filter((change) => !change.labels.includes('breaking'));
const changesWithPatch = changes.filter(
  (change) =>
    !change.labels.includes('breaking') && !change.labels.includes('feature') && !change.labels.includes('enhancement'),
);

const config: Config = {
  ci: {
    releaseBranch: 'main',
    commitMessage: 'chore(release): 1.0.0 [skip ci]',
    configFile: 'ready-go-release.config.ts',
    eventType: 'push',
    gitEmail: 'ci@woodpecker-ci.org',
    repoOwner: 'woodpecker-ci',
    repoName: 'woodpecker',
    forgeType: 'github',
    forgeToken: '123',
    forgeURL: '',
    pullRequestBranchPrefix: 'next-release/',
    isCI: true,
    debug: false,
    releasePrefix: '🎉 Release',
    includeContributors: true,
  },
  user: defaultUserConfig,
};

describe('change', () => {
  beforeAll(() => {
    const date = new Date(2000, 1, 1, 13);
    vi.setSystemTime(date);
  });

  describe('version bumping', () => {
    it('should get the correct major bump', () => {
      const nextVersion = getNextVersionFromLabels('1.0.0', config.user, changesWithMajor, false);
      expect(nextVersion).toBe('2.0.0');
    });

    it('should get the correct minor bump', () => {
      const nextVersion = getNextVersionFromLabels('1.0.0', config.user, changesWithMinor, false);
      expect(nextVersion).toBe('1.1.0');
    });

    it('should get the correct patch bump', () => {
      const nextVersion = getNextVersionFromLabels('1.0.0', config.user, changesWithPatch, false);
      expect(nextVersion).toBe('1.0.1');
    });

    it('should get the correct rc bump', () => {
      const nextVersion = getNextVersionFromLabels('1.2.3', config.user, changesWithMajor, true);
      expect(nextVersion).toBe('2.0.0-rc.0');
    });

    it('should get the correct bump from a rc', () => {
      const nextVersion = getNextVersionFromLabels('1.0.0-rc.2', config.user, changesWithPatch, false);
      expect(nextVersion).toBe('1.0.0');
    });

    it('should get the correct rc bump from a previous rc', () => {
      const nextVersion = getNextVersionFromLabels('1.0.1-rc.2', config.user, changesWithMinor, true);
      expect(nextVersion).toBe('1.1.0-rc.0');
    });

    it('should get 0.1.0 for first version with only bugfix', () => {
      const nextVersion = getNextVersionFromLabels('0.0.0', config.user, changesWithPatch, false);
      expect(nextVersion).toBe('0.1.0');
    });

    it('should increment rc counter when last release was an rc (patch changes)', () => {
      const nextVersion = getNextVersionFromLabels('3.14.0-rc.0', config.user, changesWithPatch, true);
      expect(nextVersion).toBe('3.14.0-rc.1');
    });

    it('should increment rc counter when last release was an rc (minor changes)', () => {
      const nextVersion = getNextVersionFromLabels('3.14.0-rc.0', config.user, changesWithMinor, true);
      expect(nextVersion).toBe('3.14.0-rc.1');
    });

    it('should start a new rc series when major bump escalates the base from an existing rc', () => {
      const nextVersion = getNextVersionFromLabels('3.14.0-rc.0', config.user, changesWithMajor, true);
      expect(nextVersion).toBe('4.0.0-rc.0');
    });

    it('should start a new rc series when minor bump escalates the base from an existing rc', () => {
      const nextVersion = getNextVersionFromLabels('3.14.1-rc.0', config.user, changesWithMinor, true);
      expect(nextVersion).toBe('3.15.0-rc.0');
    });

    it('should increment rc counter when patch changes stay within the same base (rc.2 → rc.3)', () => {
      const nextVersion = getNextVersionFromLabels('1.0.0-rc.2', config.user, changesWithPatch, true);
      expect(nextVersion).toBe('1.0.0-rc.3');
    });

    it('should get a patch bump for a change with only highlight label', () => {
      const highlightOnly: Change[] = [
        {
          commitHash: '111',
          author: 'Alice Wonderland',
          labels: ['highlight'],
          title: 'Highlight standalone change',
          pullRequestNumber: 2001,
        },
      ];
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightOnly, false)).toBe('1.0.1');
    });

    it('should preserve minor bump when highlight is combined with feature or enhancement', () => {
      const highlightedFeature: Change[] = [
        {
          commitHash: '112',
          author: 'Alice Wonderland',
          labels: ['feature', 'highlight'],
          title: 'Highlighted feature',
          pullRequestNumber: 2002,
        },
      ];
      const highlightedEnhancement: Change[] = [
        {
          commitHash: '113',
          author: 'Alice Wonderland',
          labels: ['highlight', 'enhancement'],
          title: 'Highlighted enhancement',
          pullRequestNumber: 2003,
        },
      ];
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedFeature, false)).toBe('1.1.0');
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedEnhancement, false)).toBe('1.1.0');
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedFeature, true)).toBe('1.1.0-rc.0');
    });

    it('should preserve patch bump when highlight is combined with bug or security', () => {
      const highlightedBug: Change[] = [
        {
          commitHash: '114',
          author: 'John Doe',
          labels: ['bug', 'highlight'],
          title: 'Highlighted bug fix',
          pullRequestNumber: 2004,
        },
      ];
      const highlightedSecurity: Change[] = [
        {
          commitHash: '115',
          author: 'John Doe',
          labels: ['security', 'highlight'],
          title: 'Highlighted security fix',
          pullRequestNumber: 2005,
        },
      ];
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedBug, false)).toBe('1.0.1');
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedSecurity, false)).toBe('1.0.1');
    });

    it('should preserve major bump when highlight is combined with breaking', () => {
      const highlightedBreaking: Change[] = [
        {
          commitHash: '116',
          author: 'John Doe',
          labels: ['breaking', 'highlight'],
          title: 'Highlighted breaking change',
          pullRequestNumber: 2006,
        },
      ];
      expect(getNextVersionFromLabels('1.0.0', config.user, highlightedBreaking, false)).toBe('2.0.0');
    });
  });

  describe('changelog generation', () => {
    it('should generate a changelog section', () => {
      const forge = new GithubForge('', '');
      const changelog = getChangeLogSection('1.0.0', 'v1.0.0', config, changes, forge, true);
      expect(changelog).toMatchSnapshot();
    });

    const forge = new GithubForge('', '');
    const newSection = getChangeLogSection('1.0.0', 'v1.0.0', config, changes, forge, true);

    it('should add a new section to an empty changelog', () => {
      const oldChangelog = '';
      const changelog = updateChangelogSection('0.0.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`# Changelog\n\n${newSection}\n`);
    });

    it('should update an existing changelog section', () => {
      const oldChangelog = `# Changelog

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release\n`;

      const changelog = updateChangelogSection('0.1.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`# Changelog\n\n${newSection}

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release\n`);
    });

    it('should preserve content before changelog', () => {
      const oldChangelog = `This is my awesome project!
It does cool things.

# Changelog

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release`;

      const changelog = updateChangelogSection('0.1.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`This is my awesome project!
It does cool things.

# Changelog\n\n${newSection}

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release\n`);
    });

    it('should leave different sections untouched', () => {
      const oldChangelog = `# Changelog

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

This is a special note that should not be touched.

### Features
- Initial release\n`;

      const changelog = updateChangelogSection('0.1.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`# Changelog\n\n${newSection}

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

This is a special note that should not be touched.

### Features
- Initial release\n`);
    });

    it('should drop sections without a version', () => {
      const oldChangelog = `# Changelog

## [Unreleased]

- Work in progress

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release\n`;

      const changelog = updateChangelogSection('0.1.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`# Changelog\n\n${newSection}

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### Features
- Initial release\n`);
    });

    it('should not split sections at subheadings starting with a link', () => {
      const oldChangelog = `# Changelog

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### [Docs](https://example.com/docs)
- Initial release\n`;

      const changelog = updateChangelogSection('0.1.0', '1.0.0', oldChangelog, newSection);
      expect(changelog).toBe(`# Changelog\n\n${newSection}

## [0.1.0](https://example.com/releases/tag/0.1.0) - 2024-01-01

### [Docs](https://example.com/docs)
- Initial release\n`);
    });

    const changelogFiles = [
      {
        name: 'should add new section',
        file: '__fixtures__/CHANGELOG_1.md',
        latestVersion: '1.0.0',
        nextVersion: '1.0.1',
      },
      {
        name: 'should update existing changelog section',
        file: '__fixtures__/CHANGELOG_2.md',
        latestVersion: '2.0.1',
        nextVersion: '2.0.3',
      },
      {
        name: 'should remove versions newer than the latest released version',
        // this happens if we bump the version in an existing release PR
        file: '__fixtures__/CHANGELOG_3.md',
        latestVersion: '2.0.1',
        nextVersion: '2.0.4',
      },
      {
        name: 'should remove previous prerelease versions as soon as the full release is added',
        file: '__fixtures__/CHANGELOG_4.md',
        latestVersion: '2.0.1-pre.1',
        nextVersion: '2.0.1',
      },
    ];
    it.each(changelogFiles)('$name', async ({ file, nextVersion, latestVersion }) => {
      const oldChangelog = await fs.readFile(path.join(__dirname, file), 'utf8');

      const forge = new GithubForge('', '');
      const newSection = getChangeLogSection(nextVersion, nextVersion, config, changes, forge, true);
      const changelog = updateChangelogSection(latestVersion, nextVersion, oldChangelog, newSection);

      expect(changelog).toMatchSnapshot();
    });

    it('should place highlight section after breaking changes and security, and before features', () => {
      const orderedChanges: Change[] = [
        {
          commitHash: 'a1',
          author: 'John Doe',
          labels: ['bug'],
          title: 'Regular bug fix',
          pullRequestNumber: 101,
        },
        {
          commitHash: 'a2',
          author: 'John Doe',
          labels: ['enhancement'],
          title: 'Regular enhancement',
          pullRequestNumber: 102,
        },
        {
          commitHash: 'a3',
          author: 'John Doe',
          labels: ['feature'],
          title: 'Regular feature',
          pullRequestNumber: 103,
        },
        {
          commitHash: 'a4',
          author: 'Alice Wonderland',
          labels: ['highlight'],
          title: 'Standalone highlight',
          pullRequestNumber: 104,
        },
        {
          commitHash: 'a5',
          author: 'Alice Wonderland',
          labels: ['security'],
          title: 'Security fix',
          pullRequestNumber: 105,
        },
        {
          commitHash: 'a6',
          author: 'Alice Wonderland',
          labels: ['breaking'],
          title: 'Breaking change',
          pullRequestNumber: 106,
        },
      ];

      const section = getChangeLogSection('2.0.0', 'v2.0.0', config, orderedChanges, forge, false);

      const breakingIdx = section.indexOf('### 💥 Breaking changes');
      const securityIdx = section.indexOf('### 🔒 Security');
      const highlightsIdx = section.indexOf('### 🌟 Highlights');
      const featuresIdx = section.indexOf('### ✨ Features');
      const enhancementIdx = section.indexOf('### 📈 Enhancement');
      const bugIdx = section.indexOf('### 🐛 Bug Fixes');

      expect(breakingIdx).toBeGreaterThan(-1);
      expect(securityIdx).toBeGreaterThan(breakingIdx);
      expect(highlightsIdx).toBeGreaterThan(securityIdx);
      expect(featuresIdx).toBeGreaterThan(highlightsIdx);
      expect(enhancementIdx).toBeGreaterThan(featuresIdx);
      expect(bugIdx).toBeGreaterThan(enhancementIdx);
      expect(section).not.toContain('### Misc');
    });

    it('should group highlighted feature, enhancement, and bug changes into highlights without duplication', () => {
      const combinedChanges: Change[] = [
        {
          commitHash: 'b1',
          author: 'Alice Wonderland',
          labels: ['feature', 'highlight'],
          title: 'Major new UI',
          pullRequestNumber: 201,
        },
        {
          commitHash: 'b2',
          author: 'Alice Wonderland',
          labels: ['highlight', 'enhancement'],
          title: 'Batch log processing',
          pullRequestNumber: 202,
        },
        {
          commitHash: 'b3',
          author: 'John Doe',
          labels: ['bug', 'highlight'],
          title: 'Critical pipeline state fix',
          pullRequestNumber: 203,
        },
        {
          commitHash: 'b4',
          author: 'John Doe',
          labels: ['feature'],
          title: 'Regular feature',
          pullRequestNumber: 204,
        },
      ];

      const section = getChangeLogSection('1.1.0', 'v1.1.0', config, combinedChanges, forge, false);

      expect(section).toBe(
        `## [1.1.0](https://github.com/woodpecker-ci/woodpecker/releases/tag/v1.1.0) - 2000-02-01

### 🌟 Highlights

- Major new UI [[#201](https://github.com/woodpecker-ci/woodpecker/pull/201)]
- Batch log processing [[#202](https://github.com/woodpecker-ci/woodpecker/pull/202)]
- Critical pipeline state fix [[#203](https://github.com/woodpecker-ci/woodpecker/pull/203)]

### ✨ Features

- Regular feature [[#204](https://github.com/woodpecker-ci/woodpecker/pull/204)]`,
      );
    });

    it('should keep breaking and security changes in their own sections even if also labeled highlight', () => {
      const highPriorityChanges: Change[] = [
        {
          commitHash: 'c1',
          author: 'Alice Wonderland',
          labels: ['highlight', 'breaking'],
          title: 'Breaking API change',
          pullRequestNumber: 301,
        },
        {
          commitHash: 'c2',
          author: 'John Doe',
          labels: ['enhancement', 'security', 'highlight'],
          title: 'Extend approval options',
          pullRequestNumber: 302,
        },
      ];

      const section = getChangeLogSection('2.0.0', 'v2.0.0', config, highPriorityChanges, forge, false);

      expect(section).toBe(
        `## [2.0.0](https://github.com/woodpecker-ci/woodpecker/releases/tag/v2.0.0) - 2000-02-01

### 💥 Breaking changes

- Breaking API change [[#301](https://github.com/woodpecker-ci/woodpecker/pull/301)]

### 🔒 Security

- Extend approval options [[#302](https://github.com/woodpecker-ci/woodpecker/pull/302)]`,
      );
    });

    it('should support custom highlight changeTypes config and match by weight priority', () => {
      const customChangeTypes = [
        {
          title: '✨ Features',
          labels: ['feature'],
          bump: 'minor' as const,
          weight: 3,
        },
        {
          title: '🔥 Notable',
          labels: ['featured'],
          bump: 'patch' as const,
          weight: 4,
        },
        {
          title: 'Misc',
          labels: ['misc'],
          bump: 'patch' as const,
          default: true,
          weight: -1,
        },
      ];
      const customConfig: Config = {
        ...config,
        user: {
          ...config.user,
          changeTypes: customChangeTypes,
        },
      };
      const customChanges: Change[] = [
        {
          commitHash: 'd1',
          author: 'Alice Wonderland',
          labels: ['feature', 'featured'],
          title: 'Custom highlighted feature',
          pullRequestNumber: 401,
        },
        {
          commitHash: 'd2',
          author: 'John Doe',
          labels: ['feature'],
          title: 'Regular feature',
          pullRequestNumber: 402,
        },
      ];

      const section = getChangeLogSection('1.1.0', 'v1.1.0', customConfig, customChanges, forge, false);

      expect(section).toBe(
        `## [1.1.0](https://github.com/woodpecker-ci/woodpecker/releases/tag/v1.1.0) - 2000-02-01

### 🔥 Notable

- Custom highlighted feature [[#401](https://github.com/woodpecker-ci/woodpecker/pull/401)]

### ✨ Features

- Regular feature [[#402](https://github.com/woodpecker-ci/woodpecker/pull/402)]`,
      );
      expect(getNextVersionFromLabels('1.0.0', customConfig.user, customChanges, false)).toBe('1.1.0');
      // ensure original changeTypes array is not mutated
      expect(customChangeTypes[0].title).toBe('✨ Features');
    });
  });

  describe('version extraction', () => {
    it('should extract version from commit messages', () => {
      const tests = [
        {
          commitMessage: '🎉 Release 1.2.3',
          expectedVersion: '1.2.3',
        },
        {
          commitMessage: '🎉 Release 1.2.3-rc.0 [skip ci]',
          expectedVersion: '1.2.3-rc.0',
        },
        {
          commitMessage: 'chore(release): 1.0.0-rc.0 [skip ci]',
          expectedVersion: '1.0.0-rc.0',
        },
      ];

      tests.forEach(({ commitMessage, expectedVersion }) => {
        expect(extractVersionFromCommitMessage(commitMessage)).toBe(expectedVersion);
      });
    });
  });
});
