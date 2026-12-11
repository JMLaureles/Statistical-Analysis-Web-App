import type { ProjectDocument } from '../../domain/projects/types'
import { parseProject, serializeProject } from './projectRepository'

const STORAGE_KEY = 'scatterlab.phase1.project'
const PROJECT_PREFIX = 'scatterlab.project.'

export function saveLocalProject(project: ProjectDocument): void { window.localStorage.setItem(`${PROJECT_PREFIX}${project.id}`, serializeProject(project)); window.localStorage.setItem(STORAGE_KEY, serializeProject(project)) }
export function loadLocalProject(): ProjectDocument | null {
  const value = window.localStorage.getItem(STORAGE_KEY)
  return value ? parseProject(value) : null
}
export function hasLocalProject(): boolean { return Boolean(window.localStorage.getItem(STORAGE_KEY)) }

export function listLocalProjects(): Pick<ProjectDocument, 'id' | 'name' | 'updatedAt'>[] {
  const projects: Pick<ProjectDocument, 'id' | 'name' | 'updatedAt'>[] = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key?.startsWith(PROJECT_PREFIX)) continue
    try { const project = parseProject(window.localStorage.getItem(key) ?? ''); projects.push({ id: project.id, name: project.name, updatedAt: project.updatedAt }) } catch { /* ignore invalid local entries */ }
  }
  return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function loadLocalProjectById(id: string): ProjectDocument | null {
  const value = window.localStorage.getItem(`${PROJECT_PREFIX}${id}`)
  return value ? parseProject(value) : null
}
