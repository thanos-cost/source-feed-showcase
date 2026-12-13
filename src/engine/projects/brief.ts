// The brief focused search sends to the query-writing model: the profile's
// owner-written parts plus the project's open issue titles and recent commit
// titles. The summary and search terms are sent only as approved in their
// current wording (#73). Built only for projects
// whose focused search the owner has switched on.
import type { ProjectConfig } from "../config.ts";
import type { Db } from "../db.ts";
import type { Brief } from "../focused-search-prompt.ts";
import { parseProfile } from "../profile.ts";
import type { CommandRunner } from "./command-runner.ts";
import { approvedParts } from "./profile-upkeep.ts";
import { commitTitles, openIssueTitles } from "./project-material.ts";

export async function buildBrief(db: Db, project: ProjectConfig, profileText: string, commands: CommandRunner): Promise<Brief> {
  const profile = parseProfile(profileText);
  const approved = approvedParts(db, project.id, profile);
  return {
    project: project.name,
    approvedSummary: approved.summary ?? "",
    approvedSearchTerms: approved.searchTerms,
    questions: profile.questions,
    avoid: profile.avoid,
    openIssues: (await openIssueTitles(project.path, commands)) ?? [],
    recentCommits: (await commitTitles(project.path, commands)) ?? [],
  };
}
