import { Route, Routes } from 'react-router-dom'
import { useSession } from './lib/session'
import { Home } from './pages/Home'
import { Invite } from './pages/Invite'
import { Login } from './pages/Login'

export default function App() {
  const session = useSession()
  if (session === undefined) return null
  // Ohne Anmeldung immer Login; die Einladungs-URL bleibt erhalten und greift danach
  if (!session) return <Login />
  return (
    <Routes>
      <Route path="/invite/:token" element={<Invite />} />
      <Route path="*" element={<Home userId={session.user.id} />} />
    </Routes>
  )
}
