import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Saqrih SiteOps',
    short_name: 'SiteOps',
    description: 'Cleaning operations and service quality management',
    start_url: '/',
    display: 'standalone',
    background_color: '#f6f7f2',
    theme_color: '#162d24',
    icons: [
      { src: '/icon.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/siteops-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
