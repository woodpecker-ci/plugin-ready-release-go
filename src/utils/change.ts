import semver from 'semver';
import { Change, UserConfig } from './types';
import { Config } from './config';
import { Forge } from '../forges/forge';

function incRC(lastVersion: string, bump: 'major' | 'minor' | 'patch'): string | null {
  if (semver.prerelease(lastVersion) === null) {
    return semver.inc(lastVersion, `pre${bump}`, 'rc');
  }

  const bumpedBase = semver.inc(lastVersion, bump);
  const parsed = semver.parse(lastVersion);
  if (parsed === null) {
    throw new Error(`Can't parse version`);
  }
  const currentBase = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  if (bumpedBase === currentBase) {
    return semver.inc(lastVersion, 'prerelease', 'rc');
  } else {
    return semver.inc(lastVersion, `pre${bump}`, 'rc');
  }
}

export function getNextVersionFromLabels(
  lastVersion: string,
  config: UserConfig,
  changes: Change[],
  shouldBeRC: boolean,
) {
  if (changes.length === 0) {
    return null;
  }

  if (semver.major(lastVersion) === 0 && semver.minor(lastVersion) === 0) {
    return semver.inc(lastVersion, 'minor');
  }

  const changeLabels = config.changeTypes!.reduce(
    (acc, c) => {
      acc[c.bump].push(...c.labels);
      return acc;
    },
    { minor: [] as string[], major: [] as string[], patch: [] as string[] },
  );

  const labels = changes.reduce((acc, change) => [...acc, ...change.labels], [] as string[]);

  if (changeLabels['major'].some((l) => labels.includes(l))) {
    if (shouldBeRC) {
      return incRC(lastVersion, 'major');
    }

    return semver.inc(lastVersion, 'major');
  }

  if (changeLabels['minor'].some((l) => labels.includes(l))) {
    if (shouldBeRC) {
      return incRC(lastVersion, 'minor');
    }

    return semver.inc(lastVersion, 'minor');
  }

  if (shouldBeRC) {
    return incRC(lastVersion, 'patch');
  }

  return semver.inc(lastVersion, 'patch');
}

export function getChangeLogSection(
  nextVersion: string,
  tag: string,
  config: Config,
  changes: Change[],
  forge: Forge,
  includeContributors: boolean,
) {
  const changeTypes = [...(config.user.changeTypes ?? [])].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  const defaultChangeType = changeTypes.find((c) => c.default);

  const changeSections = changes.reduce((acc, change) => {
    const changeType = changeTypes.find((c) => c.labels.some((l) => change.labels.includes(l))) ?? defaultChangeType;

    if (!changeType) {
      return acc;
    }

    if (!acc.has(changeType.title)) {
      acc.set(changeType.title, { default: false, ...changeType, changes: [] });
    }

    const commitLink = forge.getCommitUrl(config.ci.repoOwner!, config.ci.repoName!, change.commitHash);
    if (change.pullRequestNumber) {
      const prLink = forge.getPullRequestUrl(config.ci.repoOwner!, config.ci.repoName!, change.pullRequestNumber);
      const entry = `- ${change.title} [[#${change.pullRequestNumber}](${prLink})]`;
      acc.get(changeType.title)?.changes.push(entry);
    } else {
      const entry = `- ${change.title} ([${change.commitHash.substring(0, 7)}](${commitLink}))`;
      acc.get(changeType.title)?.changes.push(entry);
    }

    acc.get(changeType.title)?.changes.push();
    return acc;
  }, new Map<string, { title: string; weight?: number; changes: string[]; default: boolean }>());

  const changeLog = Array.from(changeSections.values())
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
    .map((changeSection) => {
      return `### ${changeSection.title}\n\n${changeSection.changes.filter((c) => c !== '').join('\n')}`;
    })
    .join('\n\n');

  const releaseLink = forge.getReleaseUrl(config.ci.repoOwner!, config.ci.repoName!, tag);

  const releaseDate = new Date().toISOString().split('T')[0];

  let section = `## [${nextVersion}](${releaseLink}) - ${releaseDate}\n\n`;

  if (includeContributors) {
    const authors = changes
      .map((change) => `@${change.author}`)
      .sort()
      .filter((v, i, a) => a.indexOf(v) === i)
      .filter((c) => !c.endsWith('[bot]'));
    if (authors.length > 0) {
      const contributors = `### ❤️ Thanks to all contributors! ❤️\n\n${authors.join(', ')}`;
      section += `${contributors}\n\n`;
    }
  }

  section += `${changeLog}`;

  return section;
}

export function updateChangelogSection(
  latestVersion: string,
  nextVersion: string,
  _oldChangelog: string,
  newSection: string,
) {
  const changelogHeadline = '# Changelog\n\n';

  const oldChangelog = _oldChangelog.replace(changelogHeadline, '');

  let sections: { version: string; section: string }[] = [];

  // only level-2 headings start a section, not e.g. `### [Docs](...)`
  const sectionStarts = Array.from(oldChangelog.matchAll(/^## \[/gm), (match) => match.index);
  sectionStarts.forEach((start, i) => {
    const end = sectionStarts[i + 1] ?? oldChangelog.length;

    const section = oldChangelog.slice(start, end).trim();
    const version = section.match(/\[(.*?)\]/)?.[1];
    if (!version) {
      throw new Error('Could not find version in changelog section');
    }
    sections.push({ version, section });
  });

  sections = sections
    .filter((s) => semver.valid(s.version) !== null) // drop sections without a version (e.g. "Unreleased"), the new release replaces them
    .filter((s) => s.version !== nextVersion) // filter out the new section
    .filter((s) => semver.compare(s.version, latestVersion) !== 1) // filter out sections that are older than the latest version as they are not released and should not be in the changelog
    .filter(
      (s) =>
        semver.prerelease(s.version) === null || !s.version.replace(/^v/, '').startsWith(nextVersion.replace(/^v/, '')),
      // filter out prerelease versions if the next version is not a prerelease
    );

  sections.push({ version: nextVersion, section: newSection });

  sections = sections.sort((a, b) => semver.compare(b.version, a.version));

  // Keep the preamble of the changelog
  const preamble = _oldChangelog.substring(0, Math.max(_oldChangelog.indexOf(changelogHeadline), 0));

  return `${preamble}${changelogHeadline}${sections.map((s) => s.section).join('\n\n')}\n`;
}

export function extractVersionFromCommitMessage(commitMessage: string) {
  const semverRegex =
    /(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?/;

  const match = commitMessage.match(semverRegex);

  if (!match) {
    throw new Error(`Could not extract version from commit message: ${commitMessage}`);
  }

  return match[0];
}
