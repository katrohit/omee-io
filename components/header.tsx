"use client"

import { useState } from "react"
import Link from "next/link"
import { Menu, X } from "lucide-react"

export default function Header() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <header className="fixed top-0 w-full z-50 backdrop-blur-sm bg-background/80 border-b border-border">
      <nav className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2 group">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-white font-bold text-lg">
            O
          </div>
          <span className="font-bold text-xl text-foreground hidden sm:inline">Omee</span>
        </Link>

        {/* Desktop Navigation */}
        <div className="hidden md:flex items-center gap-8">
          <Link href="#how" className="text-foreground hover:text-primary transition-colors">
            How it Works
          </Link>
          <Link href="#features" className="text-foreground hover:text-primary transition-colors">
            Features
          </Link>
          <Link href="#vision" className="text-foreground hover:text-primary transition-colors">
            Vision
          </Link>
        </div>

        {/* Desktop CTA */}
        <div className="hidden md:flex gap-3">
          <button className="px-6 py-2 rounded-full border-2 border-primary text-primary hover:bg-primary hover:text-primary-foreground transition-all font-semibold">
            Learn More
          </button>
          <button className="px-6 py-2 rounded-full bg-gradient-to-r from-primary to-accent text-primary-foreground hover:shadow-lg transition-all font-semibold">
            Start Creating
          </button>
        </div>

        {/* Mobile Menu Button */}
        <button className="md:hidden" onClick={() => setMobileOpen(!mobileOpen)}>
          {mobileOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </nav>

      {/* Mobile Menu */}
      {mobileOpen && (
        <div className="md:hidden bg-background border-b border-border">
          <div className="px-4 py-4 space-y-4">
            <Link href="#how" className="block text-foreground hover:text-primary">
              How it Works
            </Link>
            <Link href="#features" className="block text-foreground hover:text-primary">
              Features
            </Link>
            <Link href="#vision" className="block text-foreground hover:text-primary">
              Vision
            </Link>
            <div className="flex gap-2 pt-4">
              <button className="flex-1 px-4 py-2 rounded-full border-2 border-primary text-primary font-semibold">
                Learn More
              </button>
              <button className="flex-1 px-4 py-2 rounded-full bg-gradient-to-r from-primary to-accent text-primary-foreground font-semibold">
                Start Creating
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
