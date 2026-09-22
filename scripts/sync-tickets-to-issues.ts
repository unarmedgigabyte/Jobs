import fs from 'node:fs'
import path from 'node:path'

interface TicketIssue {
  filename: string
  numberStr: string
  title: string
  body: string
  isCompleted: boolean
}

const REPO_OWNER = 'unarmedgigabyte'
const REPO_NAME = 'Jobs'
const TICKETS_DIR = path.join(process.cwd(), 'docs', 'wayfinder', 'tickets')

function parseTickets(): TicketIssue[] {
  if (!fs.existsSync(TICKETS_DIR)) {
    throw new Error(`Tickets directory not found: ${TICKETS_DIR}`)
  }

  const files = fs.readdirSync(TICKETS_DIR)
    .filter(f => f.endsWith('.md'))
    .sort()

  const tickets: TicketIssue[] = []

  for (const filename of files) {
    const fullPath = path.join(TICKETS_DIR, filename)
    const content = fs.readFileSync(fullPath, 'utf8')
    const matchNumber = filename.match(/^(\d+)/)
    const numberStr = matchNumber ? matchNumber[1] : '000'

    const lines = content.split('\n')
    let rawTitle = lines[0].replace(/^#+\s*/, '').trim()
    if (!rawTitle) {
      rawTitle = filename.replace(/\.md$/, '')
    }

    // Clean up title format: Ensure Ticket [XXX] Prefix
    const cleanedTitle = rawTitle.replace(/^\d+:\s*/, '')
    const title = `Ticket ${numberStr}: ${cleanedTitle}`

    const isCompleted = /status[:\s]+(completed|closed|done)/i.test(content) ||
      /- \[x\]/i.test(content)

    tickets.push({
      filename,
      numberStr,
      title,
      body: content,
      isCompleted,
    })
  }

  return tickets
}

async function createGitHubIssue(
  token: string,
  ticket: TicketIssue,
  closeCompleted: boolean = false
): Promise<{ number: number; html_url: string }> {
  const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/issues`

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'NeedJob-Ticket-Sync',
    },
    body: JSON.stringify({
      title: ticket.title,
      body: ticket.body,
      labels: ['wayfinder', 'ticket', ticket.isCompleted ? 'status:completed' : 'status:open'],
    }),
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`GitHub API Error (${res.status}): ${errText}`)
  }

  const data = await res.json()

  // Only close if explicitly requested with --close-completed
  if (closeCompleted && ticket.isCompleted) {
    await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/issues/${data.number}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'NeedJob-Ticket-Sync',
      },
      body: JSON.stringify({
        state: 'closed',
        state_reason: 'completed',
      }),
    })
  }

  return { number: data.number, html_url: data.html_url }
}

async function main() {
  const args = process.argv.slice(2)
  const tokenArg = args.find(a => a.startsWith('--token='))?.split('=')[1]
  const closeCompleted = args.includes('--close-completed')
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || tokenArg

  console.log(`\n========================================`)
  console.log(`  Wayfinder Ticket to GitHub Issues Sync`)
  console.log(`  Target: ${REPO_OWNER}/${REPO_NAME}`)
  console.log(`========================================\n`)

  const tickets = parseTickets()
  console.log(`Discovered ${tickets.length} tickets in docs/wayfinder/tickets/:\n`)

  for (const t of tickets) {
    const status = t.isCompleted ? '[COMPLETED]' : '[OPEN]'
    console.log(`  ${t.numberStr} ${status.padEnd(12)} ${t.title}`)
  }

  if (!token) {
    console.log(`\n----------------------------------------`)
    console.log(`[!] No GITHUB_TOKEN provided.`)
    console.log(`To push these tickets as issues to GitHub:`)
    console.log(`  1. Generate a Personal Access Token (classic with repo scope or fine-grained with Issues read/write) at:`)
    console.log(`     https://github.com/settings/tokens`)
    console.log(`  2. Run:`)
    console.log(`     GITHUB_TOKEN=ghp_your_token npm run sync:issues`)
    console.log(`     or:`)
    console.log(`     npx tsx scripts/sync-tickets-to-issues.ts --token=ghp_your_token`)
    console.log(`----------------------------------------\n`)
    return
  }

  console.log(`\nPushing ${tickets.length} tickets to GitHub Issues...\n`)

  for (const t of tickets) {
    process.stdout.write(`Creating Issue for ${t.numberStr}: ${t.title} ... `)
    try {
      const result = await createGitHubIssue(token, t, closeCompleted)
      console.log(`DONE (#${result.number} -> ${result.html_url})`)
      // Delay slightly to prevent rate limit triggers
      await new Promise(r => setTimeout(r, 600))
    } catch (err: any) {
      console.log(`FAILED`)
      console.error(`  Error: ${err.message}`)
    }
  }

  console.log(`\nAll tickets processed successfully!`)
}

main().catch(err => {
  console.error(`Fatal error:`, err)
  process.exit(1)
})
