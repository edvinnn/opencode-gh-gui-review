import { Plugin } from "@opencode/plugin"
import { GhReviewRpc } from "./rpc"
import { createGitHubService } from "./server/github"

export default Plugin.define({
  id: "gh-review",
  async setup(ctx) {
    const service = createGitHubService()
    const registration = await ctx.rpc.register(GhReviewRpc, {
      summary: (input, context) => service.summary(input.directory, context.signal),
      files: (input, context) => service.files(input.directory, input.number, context.signal),
      threads: (input, context) => service.threads(input.directory, input.number, context.signal),
      conversation: (input, context) => service.conversation(input.directory, input.number, context.signal),
      submitReview: (input, context) => service.submitReview(input, context.signal),
      replyToThread: (input, context) => service.replyToThread(input, context.signal),
      resolveThread: (input, context) => service.resolveThread(input, context.signal),
      addComment: (input, context) => service.addComment(input, context.signal),
    })
    return async () => {
      await registration.dispose()
    }
  },
})
