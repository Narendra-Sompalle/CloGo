import { useState, type ReactNode } from 'react'

export default function CourseImage({ src, alt, fallback }: {
  src?: string | null
  alt: string
  fallback: ReactNode
}) {
  const [failedImage, setFailedImage] = useState<string>()
  if (!src || src === failedImage) return <>{fallback}</>
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailedImage(src)}/>
}
