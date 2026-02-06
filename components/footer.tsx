import { Heart } from "lucide-react"

export default function Footer() {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="bg-gradient-to-b from-background to-primary/5 border-t border-border">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        {/* Top row: brand + nav */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-6 mb-8">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-white font-bold">
              O
            </div>
            <span className="font-bold text-lg text-foreground">Omee</span>
          </div>

          <nav className="flex gap-8">
            <a href="#how" className="text-sm text-muted-foreground hover:text-primary transition-colors">
              How it Works
            </a>
            <a href="#features" className="text-sm text-muted-foreground hover:text-primary transition-colors">
              Features
            </a>
            <a href="#vision" className="text-sm text-muted-foreground hover:text-primary transition-colors">
              Vision
            </a>
          </nav>
        </div>

        {/* Bottom row */}
        <div className="border-t border-border pt-6 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground flex items-center gap-1">
            &copy; {currentYear} Omee. Made with <Heart size={16} className="text-accent" /> for creators.
          </p>
          <p className="text-sm text-muted-foreground">
            Terms and privacy policy coming soon.
          </p>
        </div>
      </div>
    </footer>
  )
}
