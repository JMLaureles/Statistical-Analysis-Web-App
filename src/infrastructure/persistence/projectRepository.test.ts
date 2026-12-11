import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import type { ProjectDocument } from '../../domain/projects/types'
import { parseProject, serializeProject } from './projectRepository'

const project: ProjectDocument = {
  schemaVersion: 1,
  id: 'project-1',
  name: 'Example project',
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
  sources: [],
  datasets: [{ id: 'dataset-1', dataset: createDataset('sample.csv', [['Score'], ['10']]), sourceId: 'source-1', createdAt: '2026-12-10T00:00:00.000Z' }],
  transformations: [],
  queries: [],
  analyses: [],
  dashboards: [],
  reports: [],
  preferences: { theme: 'system', reducedMotion: false },
}

describe('project serialization', () => {
  it('round-trips a versioned project document', () => {
    expect(parseProject(serializeProject(project))).toEqual(project)
  })

  it('rejects files without project metadata', () => {
    expect(() => parseProject('{"name":"not a project"}')).toThrow(/required project metadata/)
  })
})

