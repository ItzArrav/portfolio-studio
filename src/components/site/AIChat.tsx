import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUp, Bot, RotateCcw, Sparkles, X } from "lucide-react";
import type { PublicProfile } from "../../shared/profile";
import { chatStream } from "../../lib/api";

type Message = { role: "user" | "assistant"; content: string; sources?: string[] };

export default function AIChat({ profile }: { profile: PublicProfile }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reduce = useReducedMotion();
  const firstName = profile.identity.firstName || profile.identity.name.split(" ")[0];

  const suggestions = [
    `What does ${firstName} do best?`,
    `Has ${firstName} shipped AI products?`,
    `What's ${firstName}'s core stack?`,
    `How do I start a project?`,
  ];

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 260);
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setInput("");
    setError("");
    setSources([]);
    const userMsg: Message = { role: "user", content: text };
    const history = [...messages, userMsg];
    setMessages([...history, { role: "assistant", content: "" }]);
    setBusy(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let answer = "";

    try {
      await chatStream(
        profile.slug,
        history.map((m) => ({ role: m.role, content: m.content })),
        {
          onToken: (token) => {
            answer += token;
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = { role: "assistant", content: answer };
              return next;
            });
          },
          onDone: (srcs) => {
            setSources(srcs);
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = { role: "assistant", content: answer, sources: srcs };
              return next;
            });
          },
          onError: (err) => {
            setError(err);
            setMessages((prev) => prev.slice(0, -1));
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message);
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.role === "assistant" && !last.content) return prev.slice(0, -1);
        return prev;
      });
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function reset() {
    abortRef.current?.abort();
    setMessages([]);
    setSources([]);
    setError("");
    setBusy(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  return (
    <>
      <button
        className={`chat-fab ${open ? "is-hidden" : ""}`}
        onClick={() => setOpen(true)}
        aria-label={`Ask ${firstName}'s AI twin`}
      >
        <span className="chat-fab-icon">
          <Sparkles size={18} />
        </span>
        <span className="chat-fab-text">
          Ask my AI twin
          <small>Grounded in my resume</small>
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.aside
            className="chat-panel"
            role="dialog"
            aria-modal="false"
            aria-label={`${firstName}'s AI twin`}
            initial={reduce ? false : { opacity: 0, y: 30, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? undefined : { opacity: 0, y: 24, scale: 0.97 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          >
            <header className="chat-head">
              <div className="chat-avatar">
                <span>{(profile.identity.firstName || profile.identity.name)[0]}</span>
                <span className="chat-online" />
              </div>
              <div className="chat-head-text">
                <strong>{firstName}'s AI twin</strong>
                <span>
                  <span className="pulse-dot" /> Grounded in the resume
                </span>
              </div>
              <div className="chat-head-actions">
                {messages.length > 0 && (
                  <button className="icon-btn" onClick={reset} aria-label="New conversation">
                    <RotateCcw size={15} />
                  </button>
                )}
                <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close chat">
                  <X size={17} />
                </button>
              </div>
            </header>

            <div className="chat-body" ref={listRef}>
              {messages.length === 0 && (
                <div className="chat-intro">
                  <span className="chat-intro-icon">
                    <Bot size={22} />
                  </span>
                  <h3>Skip the small talk.</h3>
                  <p>
                    I'm a retrieval-augmented version of {firstName}'s resume. Ask about the work,
                    the stack, or how to start a project — answers stay grounded in what's actually there.
                  </p>
                  <div className="chat-suggestions">
                    {suggestions.map((s) => (
                      <button key={s} onClick={() => send(s)} disabled={busy}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m, i) => (
                <div key={i} className={`chat-msg chat-msg-${m.role}`}>
                  {m.role === "assistant" && (
                    <span className="chat-mini-avatar">
                      <Sparkles size={12} />
                    </span>
                  )}
                  <div className={`chat-bubble ${m.role}`}>
                    {m.content ? (
                      <p>{m.content}</p>
                    ) : (
                      <span className="typing">
                        <i />
                        <i />
                        <i />
                      </span>
                    )}
                    {m.role === "assistant" && m.sources && m.sources.length > 0 && (
                      <span className="chat-sources">From {m.sources.join(" · ")}</span>
                    )}
                  </div>
                </div>
              ))}

              {error && <p className="chat-error">{error}</p>}
            </div>

            <form
              className="chat-input"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={`Ask about ${firstName}'s work…`}
                maxLength={600}
                disabled={busy}
                aria-label="Your question"
              />
              <button
                type="submit"
                className="chat-send"
                disabled={!input.trim() || busy}
                aria-label="Send"
              >
                <ArrowUp size={17} />
              </button>
            </form>
            <p className="chat-disclaimer">
              AI-generated from the resume. Verify anything important by email.
            </p>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
