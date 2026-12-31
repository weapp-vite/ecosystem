/** 仅供 Node 离线使用。写入目标不得已存在；bytes 为本次写出的总字节数。 */
interface AssetOutput {
  output: string
  bytes: number
}

/** glTF 2.0 / GLB 三角网格。输出 .glb/.gltf 使用 Meshopt；仅 .wva 可选单个局部图元。 */
export declare function optimizeModel(input: string, output: string, options?: {
  mesh?: number
  primitive?: number
}): Promise<AssetOutput>

type TextureFormat = 'bc1' | 'bc3' | 'rgba8'

/** 从非交错 PNG 生成完整 KTX2 mip 链。默认 sRGB，不透明使用 BC1，其余使用 BC3。 */
export declare function optimizeTexture(input: string, output: string, options?: {
  format?: TextureFormat
  linear?: boolean
}): AssetOutput & { format: TextureFormat, width: number, height: number, levels: number }

/** 将非交错 PNG 打包为图集 JSON 和同名 PNG。帧名含扩展名，默认最大边长 2048、扩边 1 像素。 */
export declare function packAtlas(inputs: readonly string[], output: string, options?: {
  size?: number
  padding?: number
}): AssetOutput & { image: string, width: number, height: number, frames: number }
