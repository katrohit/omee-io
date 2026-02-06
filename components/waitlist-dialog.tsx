"use client"

import { useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { X, CheckCircle } from "lucide-react"
import { toast } from "sonner"

const schema = z.object({
  email: z.string().email("Please enter a valid email address"),
})

type FormData = z.infer<typeof schema>

export default function WaitlistDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [submitted, setSubmitted] = useState(false)
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  async function onSubmit(data: FormData) {
    try {
      const res = await fetch("https://formspree.io/f/mvzbpngj", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ email: data.email }),
      })

      if (!res.ok) {
        const body = await res.json()
        if (Object.hasOwn(body, 'errors')) {
          throw new Error(body.errors.map((error: any) => error.message).join(", "))
        }
        toast.error("Something went wrong")
        return
      }

      setSubmitted(true)
      toast.success("You're on the list!")
      setTimeout(() => {
        onOpenChange(false)
        setSubmitted(false)
        reset()
      }, 2000)
    } catch {
      toast.error("Something went wrong. Please try again.")
    }
  }

  function handleOpenChange(value: boolean) {
    onOpenChange(value)
    if (!value) {
      setSubmitted(false)
      reset()
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-background border border-border p-8 shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:slide-out-to-bottom-4 data-[state=open]:slide-in-from-bottom-4">
          <Dialog.Close className="absolute right-4 top-4 text-muted-foreground hover:text-foreground transition-colors">
            <X size={20} />
          </Dialog.Close>

          {submitted ? (
            <div className="text-center space-y-4 py-4">
              <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto">
                <CheckCircle size={32} className="text-green-600" />
              </div>
              <h3 className="text-2xl font-bold text-foreground">You&apos;re on the list!</h3>
              <p className="text-muted-foreground">We&apos;ll let you know when Omee is ready.</p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="space-y-2 text-center">
                <div className="w-12 h-12 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-white font-bold text-lg mx-auto">
                  O
                </div>
                <Dialog.Title className="text-2xl font-bold text-foreground">
                  Join the Waitlist
                </Dialog.Title>
                <Dialog.Description className="text-muted-foreground">
                  Be the first to know when Omee launches.
                </Dialog.Description>
              </div>

              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <div>
                  <input
                    type="email"
                    placeholder="you@example.com"
                    {...register("email")}
                    className="w-full px-4 py-3 rounded-xl border border-border bg-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  {errors.email && (
                    <p className="text-sm text-destructive mt-1">{errors.email.message}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full px-6 py-3 rounded-xl bg-gradient-to-r from-primary to-accent text-primary-foreground font-semibold hover:shadow-lg transition-all disabled:opacity-50"
                >
                  {isSubmitting ? "Joining..." : "Join Waitlist"}
                </button>
              </form>

              <p className="text-xs text-muted-foreground text-center">
                No spam, ever. We&apos;ll only email you when Omee is ready.
              </p>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
