import test from 'node:test'
import assert from 'node:assert/strict'
import {route} from '@forge/api'
import {confluenceRoute, EndpointError, jiraRoute} from '../src/platform/endpoints.ts'

test('the original whole-path route construction is unsafe', () => {
  assert.throws(() => route`${'/rest/api/3/project/RIQ'}`, /Disallowing path manipulation/)
})

test('jira route templates cover every supported endpoint', () => {
  assert.equal(jiraRoute(route, {kind: 'project', projectKey: 'RIQ'}).value, '/rest/api/3/project/RIQ')
  assert.equal(
    jiraRoute(route, {kind: 'issueTypes', projectKey: 'RIQ', startAt: 0}).value,
    '/rest/api/3/issue/createmeta/RIQ/issuetypes?maxResults=100&startAt=0'
  )
  assert.equal(
    jiraRoute(route, {kind: 'issue', issueKey: 'RIQ-1'}).value,
    '/rest/api/3/issue/RIQ-1?fields=summary,issuetype,project,description,updated,labels'
  )
})

test('confluence route templates cover every supported endpoint', () => {
  assert.equal(confluenceRoute(route, {kind: 'pageMeta', pageId: '123'}).value, '/wiki/api/v2/pages/123')
  assert.equal(confluenceRoute(route, {kind: 'page', pageId: '123'}).value, '/wiki/api/v2/pages/123?body-format=storage')
})

test('unsafe jira route parameters are rejected', () => {
  for (const endpoint of [
    {kind: 'project', projectKey: 'RIQ/../admin'},
    {kind: 'project', projectKey: 'riq'},
    {kind: 'project', projectKey: 'RIQ?x=1'},
    {kind: 'issueTypes', projectKey: 'RIQ', startAt: -1},
    {kind: 'issueTypes', projectKey: 'RIQ', startAt: 1.5},
    {kind: 'issueTypes', projectKey: 'RIQ/../x', startAt: 0},
    {kind: 'issue', issueKey: 'RIQ-1/../../x'},
    {kind: 'issue', issueKey: 'bad key'},
  ]) {
    assert.throws(() => jiraRoute(route, endpoint), EndpointError, JSON.stringify(endpoint))
  }
})

test('unsafe confluence route parameters are rejected', () => {
  for (const endpoint of [
    {kind: 'pageMeta', pageId: '12/../x'},
    {kind: 'page', pageId: 'abc'},
    {kind: 'page', pageId: '1'.repeat(21)},
    {kind: 'page', pageId: '123?body-format=view'},
  ]) {
    assert.throws(() => confluenceRoute(route, endpoint), EndpointError, JSON.stringify(endpoint))
  }
})
