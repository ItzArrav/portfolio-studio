import { useEffect, useState } from "react";
import { fetchMe, logout } from "../lib/api";

export default function AccountMenu() {
  const [username, setUsername] = useState("");

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((user) => alive && setUsername(user.username))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!username) return null;

  async function signOut() {
    await logout().catch(() => {});
    window.location.href = "/login";
  }

  return (
    <span className="studio-account">
      <span className="studio-account-dot" aria-hidden="true" />
      <span className="studio-account-name">{username}</span>
      <button type="button" onClick={signOut}>
        Log out
      </button>
    </span>
  );
}
