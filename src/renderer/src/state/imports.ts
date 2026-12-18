import { create } from 'zustand'
import type { ImportJob } from '@shared/types'
import { invoke, on } from '../lib/api'

interface ImportState {
  jobs: ImportJob[]
  loaded: boolean
  load: () => Promise<void>
}

export const ACTIVE_STATUSES = new Set<ImportJob['status']>(['queued', 'probing', 'downloading', 'processing', 'importing'])

export const useImportJobs = create<ImportState>((set) => ({
  jobs: [],
  loaded: false,
  load: async () => {
    const jobs = await invoke('import.jobs')
    set({ jobs: jobs.sort((a, b) => b.createdAt - a.createdAt), loaded: true })
  }
}))

on('import.job', (job) => {
  useImportJobs.setState((s) => {
    const i = s.jobs.findIndex((j) => j.id === job.id)
    if (i < 0) return { jobs: [job, ...s.jobs] }
    const jobs = [...s.jobs]
    jobs[i] = job
    return { jobs }
  })
})
