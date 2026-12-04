import React, { useEffect, useState } from 'react';

export default function App() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // Trigger fade-in animation shortly after mounting
    const timer = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div
      id="app-container"
      className="min-h-screen flex flex-col justify-between p-8 md:p-12 transition-colors duration-1000 ease-out selection:bg-[#f59e0b] selection:text-[#1c1917]"
    >
      {/* Top Margin Header to balance vertical negative space */}
      <div id="top-bar" className="flex justify-between items-center w-full max-w-5xl mx-auto">
        <span id="brand-indicator" className="font-mono text-xs tracking-widest text-[#78716c] uppercase">
          Studio Edition
        </span>
        <span id="date-indicator" className="font-mono text-xs tracking-widest text-[#78716c] uppercase">
          {new Date().getFullYear()}
        </span>
      </div>

      {/* Centered Greeting Card */}
      <main id="main-content" className="flex-1 flex items-center justify-center">
        <div
          id="greeting-card"
          className={`text-center transition-all duration-1000 ease-out transform ${
            mounted ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-8 scale-95'
          } max-w-2xl px-6`}
        >
          {/* Subtle Decorative accent */}
          <div id="decorative-line" className="w-12 h-[2px] bg-[#d97706] mx-auto mb-8 rounded-full" />
          
          <h1
            id="greeting-heading"
            className="text-6xl md:text-8xl font-bold tracking-tight text-[#1c1917] font-sans mb-4 leading-none"
          >
            Hello, World!
          </h1>
          
          <p
            id="greeting-subtext"
            className="text-base md:text-lg text-[#78716c] tracking-normal max-w-md mx-auto leading-relaxed"
          >
            A simple, beautifully crafted moment of greeting, rendered with absolute precision and elegant typography.
          </p>
        </div>
      </main>

      {/* Elegant minimalist footer */}
      <footer id="footer" className="w-full max-w-5xl mx-auto flex justify-center">
        <div id="footer-status" className="font-mono text-[10px] tracking-widest text-[#a8a29e] uppercase">
          Build Complete &middot; Ready
        </div>
      </footer>
    </div>
  );
}
