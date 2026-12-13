export const noteColors: { id: string; label: string; bg: string }[] = [
  { id: 'default', label: 'Standard', bg: '#ffffff' },
  { id: 'red', label: 'Rot', bg: '#faafa8' },
  { id: 'orange', label: 'Orange', bg: '#f39f76' },
  { id: 'yellow', label: 'Gelb', bg: '#fff8b8' },
  { id: 'green', label: 'Grün', bg: '#e2f6d3' },
  { id: 'teal', label: 'Türkis', bg: '#b4ddd3' },
  { id: 'blue', label: 'Blau', bg: '#d4e4ed' },
  { id: 'darkblue', label: 'Dunkelblau', bg: '#aeccdc' },
  { id: 'purple', label: 'Lila', bg: '#d3bfdb' },
  { id: 'pink', label: 'Rosa', bg: '#f6e2dd' },
  { id: 'brown', label: 'Braun', bg: '#e9e3d4' },
  { id: 'gray', label: 'Grau', bg: '#efeff1' },
]

export const colorBg = (id: string) => noteColors.find((c) => c.id === id)?.bg ?? '#ffffff'
