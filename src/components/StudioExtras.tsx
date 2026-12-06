import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { fetchMe, logout } from "../lib/api";

export default function StudioExtras({
  current,
}: {
  current?: "portfolio" | "resume";
}) {
  const [isSuperadmin, setIsSuperadmin] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((user) => alive && setIsSuperadmin(user.role === "superadmin"))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function signOut() {
    await logout().catch(() => {});
    window.location.href = "/login";
  }

  return (
    <details className="studio-extras">
      <summary>
        Extras <ChevronDown size={12} />
      </summary>
      <div className="studio-extras-menu">
        <Link
          to="/studio/portfolio"
          className={current === "portfolio" ? "is-current" : ""}
        >
          Portfolio builder
        </Link>
        <Link to="/studio/resume" className={current === "resume" ? "is-current" : ""}>
          Resume builder
        </Link>
        {isSuperadmin && <Link to="/studio/users">Users</Link>}
        <span>Job search is the main workspace.</span>
        <button type="button" className="studio-extras-logout" onClick={signOut}>
          Log out
        </button>
      </div>
    </details>
  );
}
