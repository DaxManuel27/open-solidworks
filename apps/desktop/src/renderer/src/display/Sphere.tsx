import { useEffect, useRef, useState } from 'react'
import type { Appearance } from '../../../shared/tools.gen'
import type { AppearanceMaterial } from '../viewport/appearance-material'
import { sphereMaterial, studio } from './studio'

/** A picture of an appearance on a sphere. */
export function Thumbnail(props: { look: Appearance; size: number }) {
  const [image, setImage] = useState<string | null>(null)
  const { look, size } = props
  const key = JSON.stringify(look)
  useEffect(() => {
    let live = true
    void studio()
      .thumbnail(JSON.parse(key) as Appearance)
      .then((url) => live && setImage(url))
    return () => {
      live = false
    }
  }, [key])
  const style = { width: size, height: size }
  return image ? (
    <img className="look-thumbnail" src={image} style={style} alt="" draggable={false} />
  ) : (
    <span className="look-thumbnail" style={style} />
  )
}

/** A sphere that follows an appearance as it is edited. */
export function LiveSphere(props: { look: Appearance }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const material = useRef<AppearanceMaterial | null>(null)
  const { look } = props
  useEffect(() => {
    material.current = sphereMaterial()
    return () => {
      material.current?.free()
      material.current = null
    }
  }, [])
  useEffect(() => {
    const draw = () => {
      if (canvas.current && material.current) studio().draw(material.current, look, canvas.current)
    }
    draw()
    return studio().onLoad(draw)
  }, [look])
  return <canvas ref={canvas} className="look-sphere" width={320} height={240} />
}
