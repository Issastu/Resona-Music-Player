export function artUrl(id: string | null | undefined, size: 'sm' | 'lg' = 'sm'): string | null {
  return id ? `resona://art/${id}/${size}` : null
}

export function playlistArtUrl(id: number, version: number): string {
  return `resona://playlist-art/${id}?v=${version}`
}

export function mediaUrl(trackId: number): string {
  return `resona://media/${trackId}`
}
