import type { QuestStatus, ShotFrame, StoryNode, StoryProject } from '@wevu/pixijs/story'
import { createStoryEditor, createStoryPlayer, readStoryProject } from '@wevu/pixijs/story'
import { expectError, expectType } from 'tsd'

const project = readStoryProject('{}')
expectType<StoryProject>(project)
const e = createStoryEditor(project)
const p = createStoryPlayer(project)
expectType<StoryNode>(p.node)
expectType<QuestStatus>(p.status('first'))
expectType<boolean>(p.choose('start', 'open'))
expectType<ShotFrame | undefined>(p.sample())
expectError(p.report('open', 'two'))
expectError(e.putChoice('dock', { id: 'a', label: 'x', to: 'end', when: [{ kind: 'eval', value: 'true' }] }))
expectError((project.start = 'other'))
