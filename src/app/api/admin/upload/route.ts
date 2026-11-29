import { promises as fs } from 'fs'
import path from 'path'
import { requireAdmin } from '@/lib/auth'
import { ApiError, handleError, ok } from '@/lib/api'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 5 * 1024 * 1024 // 5 MB
const ALLOWED = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

// POST /api/admin/upload - multipart image upload into /public/uploads
export async function POST(req: Request) {
  try {
    await requireAdmin()

    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) throw new ApiError(422, 'Attach an image file in the "file" field.')
    if (!ALLOWED.has(file.type)) {
      throw new ApiError(422, 'Only PNG, JPEG, WebP or GIF images are allowed.')
    }
    if (file.size > MAX_BYTES) throw new ApiError(422, 'Image must be under 5 MB.')

    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : file.type === 'image/gif' ? 'gif' : 'jpg'
    const safeName = file.name
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(-40)
    const filename = `${Date.now()}-${safeName || 'image'}.${ext}`
    const dir = path.join(process.cwd(), 'public', 'uploads')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()))

    return ok({ url: `/uploads/${filename}` }, 201)
  } catch (err) {
    return handleError(err)
  }
}
