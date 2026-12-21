import type {route as forgeRoute} from '@forge/api'

// Typed endpoint descriptors. Parameters are validated here, before they are
// interpolated into a Forge route template, so a malformed id can never reach
// the product proxy.
export type RouteBuilder = typeof forgeRoute
export type ProductRoute = ReturnType<RouteBuilder>

export type JiraEndpoint =
  | {kind: 'project'; projectKey: string}
  | {kind: 'issueTypes'; projectKey: string; startAt: number}
  | {kind: 'issue'; issueKey: string}
  | {kind: 'createIssue'}
  | {kind: 'searchJql'}
  | {kind: 'myPermissions'}

export type ConfluenceEndpoint = {kind: 'pageMeta'; pageId: string} | {kind: 'page'; pageId: string}

export class EndpointError extends Error {
  constructor() {
    super('INVALID_ENDPOINT')
    this.name = 'EndpointError'
  }
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,31}$/
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,31}-\d{1,10}$/
const PAGE_ID = /^\d{1,20}$/

function segment(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new EndpointError()
  return value
}

function startAt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1_000_000) {
    throw new EndpointError()
  }
  return value
}

export function jiraRoute(route: RouteBuilder, endpoint: JiraEndpoint): ProductRoute {
  switch (endpoint.kind) {
    case 'project':
      return route`/rest/api/3/project/${segment(endpoint.projectKey, PROJECT_KEY)}`
    case 'issueTypes':
      return route`/rest/api/3/issue/createmeta/${segment(endpoint.projectKey, PROJECT_KEY)}/issuetypes?maxResults=100&startAt=${startAt(endpoint.startAt)}`
    case 'issue':
      return route`/rest/api/3/issue/${segment(endpoint.issueKey, ISSUE_KEY)}?fields=summary,issuetype,project,description,updated,labels`
    case 'createIssue':
      return route`/rest/api/3/issue`
    case 'searchJql':
      return route`/rest/api/3/search/jql`
    case 'myPermissions':
      return route`/rest/api/3/mypermissions?permissions=ADMINISTER`
    default:
      throw new EndpointError()
  }
}

export function confluenceRoute(route: RouteBuilder, endpoint: ConfluenceEndpoint): ProductRoute {
  switch (endpoint.kind) {
    case 'pageMeta':
      return route`/wiki/api/v2/pages/${segment(endpoint.pageId, PAGE_ID)}`
    case 'page':
      return route`/wiki/api/v2/pages/${segment(endpoint.pageId, PAGE_ID)}?body-format=storage`
    default:
      throw new EndpointError()
  }
}
