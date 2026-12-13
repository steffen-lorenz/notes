export type Workspace = { id: string; name: string; role: 'owner' | 'member' }

export type Note = {
  id: string
  workspace_id: string
  title: string
  color: string
  pinned: boolean
  archived: boolean
  position: number
  created_at: string
  updated_at: string
}

export type Item = {
  id: string
  note_id: string
  workspace_id: string
  text: string
  checked: boolean
  position: number
  quantity: string | null
  category_id: string | null
  source: string
  needs_review: boolean
  image_path: string | null
  created_at: string
  updated_at: string
}

export type Member = { user_id: string; role: string; display_name: string }

export type Category = { id: string; workspace_id: string; name: string; position: number }
