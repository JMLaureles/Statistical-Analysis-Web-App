import type { ProjectDocument } from '../../domain/projects/types'

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: string
}

/** Persistence boundary for IndexedDB, file export, or a future server adapter. */
export interface ProjectRepository {
  list(): Promise<readonly ProjectSummary[]>
  get(id: string): Promise<ProjectDocument | null>
  save(project: ProjectDocument): Promise<void>
  delete(id: string): Promise<void>
}

export function serializeProject(project: ProjectDocument): string {
  return JSON.stringify(project, null, 2)
}

export function parseProject(serialized: string): ProjectDocument {
  const parsed: unknown = JSON.parse(serialized)
  if (!parsed || typeof parsed !== 'object' || !('schemaVersion' in parsed) || !('id' in parsed)) {
    throw new Error('The project file is missing required project metadata.')
  }
  return parsed as ProjectDocument
}

