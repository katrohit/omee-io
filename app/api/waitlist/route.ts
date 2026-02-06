import { NextResponse } from "next/server"
import { z } from "zod"
import fs from "fs"
import path from "path"

const emailSchema = z.object({
  email: z.string().email("Invalid email address"),
})

function getFilePath() {
  if (process.env.VERCEL) {
    return "/tmp/waitlist.json"
  }
  return path.join(process.cwd(), "waitlist.json")
}

function readEntries(): { email: string; createdAt: string }[] {
  const filePath = getFilePath()
  try {
    const data = fs.readFileSync(filePath, "utf-8")
    return JSON.parse(data)
  } catch {
    return []
  }
}

function writeEntries(entries: { email: string; createdAt: string }[]) {
  const filePath = getFilePath()
  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2))
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const result = emailSchema.safeParse(body)

    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0].message },
        { status: 400 }
      )
    }

    const email = result.data.email.toLowerCase()
    const entries = readEntries()

    if (entries.some((e) => e.email === email)) {
      return NextResponse.json(
        { error: "This email is already on the waitlist" },
        { status: 409 }
      )
    }

    entries.push({ email, createdAt: new Date().toISOString() })
    writeEntries(entries)

    return NextResponse.json({ success: true, position: entries.length })
  } catch {
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    )
  }
}

export async function GET() {
  const entries = readEntries()
  return NextResponse.json({ count: entries.length, entries })
}
