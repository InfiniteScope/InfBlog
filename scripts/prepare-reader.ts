// Keep the feed parser and image pipeline in separate processes on small hosts.
async function main() {
  if (!process.argv.includes("--reading-only")) {
    const { preparePictures } = await import("../lib/prepare-pictures")
    console.log("pictures", JSON.stringify(await preparePictures()))
  }
  if (!process.argv.includes("--images-only")) {
    const { prepareReading } = await import("../lib/prepare-reading")
    const { prisma } = await import("../lib/prisma")
    try {
      console.log("reading", JSON.stringify(await prepareReading()))
    } finally {
      await prisma.$disconnect()
    }
  }
  console.log("peak MiB", Math.ceil(process.resourceUsage().maxRSS / 1024))
}
main().catch(() => {
  console.error("Reader refresh failed")
  process.exitCode = 1
})
