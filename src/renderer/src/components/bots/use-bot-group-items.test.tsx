// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { BotActivity } from '../../../../shared/bots/bot-activity-model'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  botGroupMemberSessionIds,
  botGroupSessionIds,
  type BotGroup
} from '../../../../shared/bots/bot-group'
import {
  botGroupItemSource,
  botGroupNeedSource,
  type BotGroupItemsScope
} from '../../../../shared/bots/bot-group-items-scope'
import type { BotItemFilter } from '../../../../shared/bots/bot-item-groups'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { botNow, botNeedsYouCount } from '../../../../shared/bots/bot-now'
import type { BotItemsRead } from './items/use-bot-items'
import { useBotGroupItems, type BotGroupItems } from './use-bot-group-items'

const NOW = 1_000_000

const kestrel: Bot = {
  id: 'bot-kestrel',
  name: 'Kestrel',
  hostId: 'local',
  folder: 'kestrel',
  folderWorkspaceId: 'ws-kestrel',
  agent: 'claude',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'home-kestrel',
  createdAt: 1,
  updatedAt: 1
}

const linden: Bot = {
  ...kestrel,
  id: 'bot-linden',
  name: 'Linden',
  folder: 'linden',
  folderWorkspaceId: 'ws-linden',
  chatSessionId: 'home-linden'
}

const remoteBot: Bot = stampBotHost('runtime:env-remote', {
  ...kestrel,
  id: 'bot-remote',
  name: 'Cove',
  folder: 'cove',
  folderWorkspaceId: 'ws-cove',
  chatSessionId: 'home-remote'
})

const harbor: BotGroup = {
  id: 'group-harbor',
  name: 'Harbor',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'harbor',
  folderWorkspaceId: 'ws-harbor',
  replyMode: { kind: 'mentions' },
  members: [
    { botId: kestrel.id, sessionId: 'room-harbor-kestrel' },
    { botId: linden.id, sessionId: 'room-harbor-linden' }
  ],
  threads: [
    {
      id: 'thread-harbor-1',
      createdAt: 2,
      title: 'Deploy freeze',
      members: [
        { botId: kestrel.id, sessionId: 'thread-harbor-kestrel' },
        { botId: linden.id, sessionId: 'thread-harbor-linden' }
      ]
    }
  ],
  remoteMembers: [
    {
      environmentId: 'env-remote',
      botId: remoteBot.id,
      chatSessionId: 'home-remote',
      computer: 'Studio',
      joinedAfter: 0,
      name: remoteBot.name,
      avatar: null,
      agent: 'claude'
    }
  ]
}

const cinder: BotGroup = {
  id: 'group-cinder',
  name: 'Cinder',
  hostId: 'local',
  revision: 1,
  createdAt: 3,
  folder: 'cinder',
  folderWorkspaceId: 'ws-cinder',
  replyMode: { kind: 'mentions' },
  members: [{ botId: kestrel.id, sessionId: 'room-cinder-kestrel' }]
}

const harborLindenItem = makeTestBotItem(38, {
  status: 'planned',
  title: 'Audit webhook retry backoff',
  owner: { botId: linden.id, name: linden.name },
  chat: { kind: 'chat', id: 'room-harbor-linden', title: 'Harbor' }
})

const cinderDecisionItem = makeTestBotItem(19, {
  status: 'needs_you',
  title: 'Rotate staging API keys',
  owner: { botId: kestrel.id, name: kestrel.name },
  chat: { kind: 'chat', id: 'room-cinder-kestrel', title: 'Cinder' }
})

const remoteHomeItem = makeTestBotItem(51, {
  status: 'waiting',
  title: 'Sync remote billing report',
  owner: { botId: remoteBot.id, name: remoteBot.name },
  chat: { kind: 'home', id: 'home-remote', title: null }
})

const emptyActivity: BotActivity = {
  workers: [],
  inProgress: [],
  completed: [],
  automations: [],
  waits: []
}

type MockState = {
  itemsByBot: Map<string, BotItem[]>
  activityByBot: Map<string, BotActivity>
  chatStateByBot: Map<string, 'waiting' | 'working' | null>
  chatsByBot: Map<string, BotChatTreeChat[]>
  publishedNeedsYou: Map<string, number>
  unscopedFailBots: Set<string>
  scopedFailBots: Set<string>
  scopedRetryCalls: number
  unscopedCalls: string[]
}

const mockState: MockState = {
  itemsByBot: new Map(),
  activityByBot: new Map(),
  chatStateByBot: new Map(),
  chatsByBot: new Map(),
  publishedNeedsYou: new Map(),
  unscopedFailBots: new Set(),
  scopedFailBots: new Set(),
  scopedRetryCalls: 0,
  unscopedCalls: []
}

vi.mock('@/lib/bot-host-views', () => ({ useBotHostOffline: () => false }))
vi.mock('@/lib/bot-own-work', () => ({
  useBotOthersWorkScope: () => ({
    hasChat: () => false,
    hasPane: () => false,
    hasDispatch: () => false,
    hasAutomation: () => false,
    hasWorkspace: () => false
  })
}))
vi.mock('./bot-automation-card', () => ({
  botAutomationCardRows: () => [],
  botNextRun: () => null
}))
vi.mock('./use-bot-activity', () => ({
  useBotActivity: (bot: Bot) => mockState.activityByBot.get(bot.id) ?? emptyActivity
}))
vi.mock('./use-bot-chat-tree', () => ({
  useBotChatTree: (bot: Bot) => ({ chats: mockState.chatsByBot.get(bot.id) ?? [] })
}))
vi.mock('./use-bot-now', () => ({
  useBotNow: (bot: Bot) =>
    botNow({
      activity: mockState.activityByBot.get(bot.id) ?? emptyActivity,
      chatState: mockState.chatStateByBot.get(bot.id) ?? null
    }),
  useBotNeedsYouCount: (bot: Bot, now: { needsYou: number }) => {
    const items = mockState.itemsByBot.get(bot.id) ?? []
    const itemNeeds = items.filter((item) => item.status === 'needs_you').length
    const total = botNeedsYouCount(now.needsYou, itemNeeds)
    mockState.publishedNeedsYou.set(bot.id, total)
    return total
  }
}))
vi.mock('./items/use-bot-items-seen-mark', () => ({
  useBotItemsSeenMark: (_bot: Bot, read: BotItemsRead | null) => read?.seenEventId ?? null
}))
vi.mock('./items/use-bot-items', () => ({
  botItemsLastRead: () => null,
  readMoreBotItems: async () => null,
  useBotItems: (bot: Bot | null) => {
    if (!bot) {
      return { read: null, state: 'loading', refreshFailed: false, landed: false, retry: () => {} }
    }
    mockState.unscopedCalls.push(bot.id)
    if (mockState.unscopedFailBots.has(bot.id)) {
      return { read: null, state: 'failed', refreshFailed: false, landed: false, retry: () => {} }
    }
    return {
      read: { items: mockState.itemsByBot.get(bot.id) ?? [], counts: {}, seenEventId: 'e10' },
      state: 'ready',
      refreshFailed: false,
      landed: true,
      retry: () => {}
    }
  },
  useBotChatItems: (bot: Bot, chatIds: readonly string[] | null) => {
    const retry = () => {
      mockState.scopedRetryCalls += 1
      mockState.scopedFailBots.delete(bot.id)
    }
    if (chatIds === null) {
      return { read: null, failed: false, landed: false, retry, readMore: async () => null }
    }
    if (chatIds.length === 0) {
      return {
        read: { items: [], counts: {}, seenEventId: 'e0' },
        failed: false,
        landed: true,
        retry,
        readMore: async () => null
      }
    }
    if (mockState.scopedFailBots.has(bot.id)) {
      return { read: null, failed: true, landed: false, retry, readMore: async () => null }
    }
    const items = (mockState.itemsByBot.get(bot.id) ?? []).filter((item) =>
      chatIds.includes(item.chat.id)
    )
    return {
      read: { items, counts: {}, seenEventId: 'e10' },
      failed: false,
      landed: true,
      retry,
      readMore: async () => null
    }
  }
}))

function resetMockState(): void {
  mockState.itemsByBot.clear()
  mockState.activityByBot.clear()
  mockState.chatStateByBot.clear()
  mockState.chatsByBot.clear()
  mockState.publishedNeedsYou.clear()
  mockState.unscopedFailBots.clear()
  mockState.scopedFailBots.clear()
  mockState.scopedRetryCalls = 0
  mockState.unscopedCalls = []
}

function Harness({
  group,
  members,
  scope,
  botIds = null,
  needsYou = false,
  onResult
}: {
  group: BotGroup
  members: readonly Bot[]
  scope: BotGroupItemsScope
  botIds?: readonly string[] | null
  needsYou?: boolean
  onResult: (result: BotGroupItems) => void
}): React.JSX.Element {
  const chatIds = useMemo(
    () => (scope === 'group' ? botGroupSessionIds([group, ...(group.threads ?? [])]) : null),
    [group, scope]
  )
  const filter: BotItemFilter = useMemo(
    () => ({ chatIds, botIds, needsYou }),
    [chatIds, botIds, needsYou]
  )
  const memberChatIds = useMemo(
    () => (scope === 'group' ? (bot: Bot) => botGroupMemberSessionIds(group, bot) : undefined),
    [group, scope]
  )
  const result = useBotGroupItems(members, filter, NOW, memberChatIds)
  onResult(result)
  return <>{result.readers}</>
}

afterEach(() => {
  cleanup()
  resetMockState()
})

describe('useBotGroupItems group scoping', () => {
  it('isolates shared member work across two groups, preserves itemless thread worker approvals & working sessions, and updates counts on scope switch and answer', () => {
    const threadApprovalWorker = {
      kind: 'worker' as const,
      key: 'worker:ctx-thread-ask',
      dispatchId: 'ctx-thread-ask',
      title: 'release-audit',
      dot: 'permission' as const,
      origin: { kind: 'session' as const, label: 'Harbor' },
      paneKey: 'pane-1',
      workspaceId: 'ws-1',
      at: NOW,
      worker: null
    }
    const threadRunningWorker = {
      kind: 'worker' as const,
      key: 'worker:ctx-thread-run',
      dispatchId: 'ctx-thread-run',
      title: 'manifest-check',
      dot: 'working' as const,
      origin: { kind: 'session' as const, label: 'Harbor' },
      paneKey: 'pane-2',
      workspaceId: 'ws-2',
      at: NOW,
      worker: null
    }
    mockState.itemsByBot.set(kestrel.id, [cinderDecisionItem])
    mockState.itemsByBot.set(linden.id, [harborLindenItem])
    mockState.itemsByBot.set(remoteBot.id, [remoteHomeItem])
    mockState.chatStateByBot.set(kestrel.id, 'waiting')
    mockState.activityByBot.set(kestrel.id, {
      ...emptyActivity,
      workers: [threadApprovalWorker, threadRunningWorker]
    })
    mockState.chatsByBot.set(kestrel.id, [
      {
        chatId: 'thread-harbor-kestrel',
        title: 'Harbor · Deploy freeze',
        origin: 'side',
        live: 'idle',
        lastActiveAt: NOW,
        unread: false,
        closed: false,
        running: [
          {
            key: 'worker:ctx-thread-ask',
            title: 'release-audit',
            state: 'needs-you',
            startedAt: NOW,
            dispatchId: 'ctx-thread-ask'
          },
          {
            key: 'worker:ctx-thread-run',
            title: 'manifest-check',
            state: 'running',
            startedAt: NOW,
            dispatchId: 'ctx-thread-run'
          }
        ],
        runningTotal: 2,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    ])

    let harborView!: BotGroupItems
    let cinderView!: BotGroupItems
    const harborRender = render(
      <Harness
        group={harbor}
        members={[kestrel, linden, remoteBot]}
        scope="group"
        onResult={(r) => {
          harborView = r
        }}
      />
    )
    const cinderRender = render(
      <Harness
        group={cinder}
        members={[kestrel]}
        scope="group"
        onResult={(r) => {
          cinderView = r
        }}
      />
    )

    // Default "From Harbor": itemless thread worker approval & working session survive; Cinder item, Home Chat ask, and remote Home item stay out.
    expect(harborView.ready).toBe(true)
    expect(harborView.needs.map((n) => n.kind)).toEqual(['session'])
    expect(harborView.needsYou).toBe(1)
    expect(harborView.working).toBe(1)
    expect(harborView.list.groups.needs_you).toHaveLength(0)
    expect(harborView.list.groups.planned.map((i) => i.uid)).toEqual([harborLindenItem.uid])
    expect(harborView.list.groups.waiting).toHaveLength(0)
    expect(harborView.openCounts.get(kestrel.id)).toBe(0)
    expect(harborView.openCounts.get(linden.id)).toBe(1)
    expect(harborView.openCounts.get(remoteBot.id)).toBe(0)

    // Default "From Cinder": only Cinder's decision item shows.
    expect(cinderView.needs).toHaveLength(0)
    expect(cinderView.list.groups.needs_you.map((i) => i.uid)).toEqual([cinderDecisionItem.uid])
    expect(cinderView.needsYou).toBe(1)
    expect(cinderView.working).toBe(0)

    // Global badge publishing for Kestrel stays unfiltered: thread worker ask + Home Chat ask + Cinder decision item = 3.
    expect(mockState.publishedNeedsYou.get(kestrel.id)).toBe(3)

    // Switch Harbor to "Everything" and narrow to Kestrel: outside items and asks appear with source labels.
    harborRender.rerender(
      <Harness
        group={harbor}
        members={[kestrel, linden, remoteBot]}
        scope="all"
        botIds={[kestrel.id]}
        onResult={(r) => {
          harborView = r
        }}
      />
    )
    expect(harborView.needs.map((n) => n.kind)).toEqual(['chat', 'session'])
    expect(harborView.list.groups.needs_you.map((i) => i.uid)).toEqual([cinderDecisionItem.uid])
    expect(harborView.list.groups.planned).toHaveLength(0)
    expect(harborView.needsYou).toBe(3)
    expect(harborView.openCounts.get(kestrel.id)).toBe(1)
    expect(harborView.openCounts.get(remoteBot.id)).toBe(1)

    const labels = { home: 'Home Chat', chatFallback: 'Chat', botSettings: 'Bot settings' }
    const harborIds = new Set(botGroupSessionIds([harbor, ...(harbor.threads ?? [])]))
    const homeNeed = harborView.needs.find((n) => n.kind === 'chat')!
    const threadNeed = harborView.needs.find((n) => n.kind === 'session')!
    const ctx = {
      groupHostId: harbor.hostId,
      groupIds: harborIds,
      hostGroups: [harbor, cinder],
      labels
    }
    expect(
      botGroupNeedSource(homeNeed, kestrel, ctx, harborView.needChatOf(homeNeed), harborView.itemOf)
    ).toBe('Home Chat')
    expect(
      botGroupNeedSource(
        threadNeed,
        kestrel,
        ctx,
        harborView.needChatOf(threadNeed),
        harborView.itemOf
      )
    ).toBeNull()
    expect(botGroupItemSource(cinderDecisionItem, [harbor, cinder], labels)).toBe('Cinder')
    expect(botGroupItemSource(remoteHomeItem, [harbor, cinder], labels)).toBe('Home Chat')

    // Answer the thread worker ask once: Harbor local drops 1->0, Cinder stays 1, Harbor Everything & global drop 3->2.
    act(() => {
      mockState.activityByBot.set(kestrel.id, {
        ...emptyActivity,
        workers: [threadRunningWorker]
      })
    })
    harborRender.rerender(
      <Harness
        group={harbor}
        members={[kestrel, linden, remoteBot]}
        scope="group"
        botIds={[kestrel.id]}
        onResult={(r) => {
          harborView = r
        }}
      />
    )
    cinderRender.rerender(
      <Harness
        group={cinder}
        members={[kestrel]}
        scope="group"
        onResult={(r) => {
          cinderView = r
        }}
      />
    )
    expect(harborView.needs).toHaveLength(0)
    expect(harborView.needsYou).toBe(0)
    expect(harborView.working).toBe(1)
    expect(cinderView.needsYou).toBe(1)
    expect(mockState.publishedNeedsYou.get(kestrel.id)).toBe(2)
  })

  it('does not block or break retry on secondary read failures, and renders legacy items with no source info', () => {
    const legacyGroup: BotGroup = {
      id: 'legacy-group',
      name: 'Legacy',
      hostId: 'local',
      revision: 1,
      createdAt: 1,
      folder: 'legacy',
      folderWorkspaceId: 'ws-legacy',
      replyMode: { kind: 'mentions' },
      members: [{ botId: kestrel.id, sessionId: 'room-legacy' }]
    }
    const legacyItem = makeTestBotItem(7, {
      status: 'waiting',
      title: 'Old work',
      owner: { botId: kestrel.id, name: kestrel.name },
      chat: { kind: 'chat', id: 'unknown-chat', title: null }
    })
    mockState.itemsByBot.set(kestrel.id, [legacyItem])
    // Full unscoped read fails, but scoped read succeeds: From <group> never calls full read and stays ready.
    mockState.unscopedFailBots.add(kestrel.id)

    let view!: BotGroupItems
    const viewRender = render(
      <Harness
        group={legacyGroup}
        members={[kestrel]}
        scope="group"
        onResult={(r) => {
          view = r
        }}
      />
    )
    expect(view.ready).toBe(true)
    expect(view.failedRetry).toBeNull()
    expect(mockState.unscopedCalls).toEqual([])

    // When the scoped read itself fails, failedRetry retries it cleanly.
    mockState.scopedFailBots.add(kestrel.id)
    viewRender.rerender(
      <Harness
        group={cinder}
        members={[kestrel]}
        scope="group"
        onResult={(r) => {
          view = r
        }}
      />
    )
    expect(view.ready).toBe(false)
    expect(view.failedRetry).not.toBeNull()
    act(() => view.failedRetry?.())
    expect(mockState.scopedRetryCalls).toBe(1)

    // Old item with title: null renders in Everything with fallback source label "Chat".
    mockState.unscopedFailBots.delete(kestrel.id)
    viewRender.rerender(
      <Harness
        group={legacyGroup}
        members={[kestrel]}
        scope="all"
        onResult={(r) => {
          view = r
        }}
      />
    )
    expect(view.list.groups.waiting.map((i) => i.uid)).toEqual([legacyItem.uid])
    expect(
      botGroupItemSource(legacyItem, [legacyGroup], {
        home: 'Home Chat',
        chatFallback: 'Chat',
        botSettings: 'Bot settings'
      })
    ).toBe('Chat')
  })
})
