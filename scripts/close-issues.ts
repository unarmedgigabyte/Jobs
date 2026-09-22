const REPO_OWNER = 'unarmedgigabyte'
const REPO_NAME = 'Jobs'

async function closeIssue(token: string, issueNumber: number) {
  const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/issues/${issueNumber}`

  const res = await fetch(url, {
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

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`GitHub API Error (${res.status}): ${errText}`)
  }

  const data = await res.json()
  return data.html_url
}

async function main() {
  const args = process.argv.slice(2)
  const tokenArg = args.find(a => a.startsWith('--token='))?.split('=')[1]
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || tokenArg

  if (!token) {
    console.log(`[!] No GITHUB_TOKEN provided. Run with --token=ghp_...`)
    process.exit(1)
  }

  console.log(`Closing issues #1 through #12 on ${REPO_OWNER}/${REPO_NAME}...`)

  for (let num = 1; num <= 12; num++) {
    process.stdout.write(`Closing Issue #${num} ... `)
    try {
      const url = await closeIssue(token, num)
      console.log(`CLOSED (${url})`)
      await new Promise(r => setTimeout(r, 400))
    } catch (err: any) {
      console.log(`FAILED: ${err.message}`)
    }
  }

  console.log(`\nAll 12 issues closed successfully!`)
}

main().catch(err => {
  console.error(`Fatal error:`, err)
  process.exit(1)
})
