# Review a model pull request

In the hosted editor, choose **Project → Pull requests** and open a review.
You can stay on Main or your current branch while reviewing another branch.

## Follow the discussion

**Conversation** brings comments, reviews and branch commits together in time
order. An agent edit appears under the agent's name. Expand a group of commits
to see individual revisions. Expand a resolved thread to read earlier replies.
Use the smile button to react to a comment. Select your reaction again to remove it.

![A reviewer asks about clearance before the next group of agent commits](images/pull-request-conversation-dark.png)

The open list and review check for updates every five seconds while visible.
**Reconnecting** means the information on screen may be behind. A draft comment
stays in the editor while new work comes in. The timeline shows up to 200 recent
branch commits.

## Compare the drawings

Open **Changes** to see the target on the left and the proposed branch on the
right. Sheets with direct edits come first. Other sheets may also show changes
in a view. Search by number or title, or step through the set with the arrows.
Use **Expand comparison** for more room. Press Escape to return to the review.

![Expanded comparison of two revisions of A-101](images/pull-request-split-dark.png)

Try **Swipe** to move the dividing line across a detail or **Overlay** to see
both versions together. Turn off **Halftone** for stronger background lines.
Use **Records** to find an individual change by name, type or status.
**Compare in 3D** opens a separate read-only view in the review. On large
models, choose a record to focus on its geometry.

![Swipe comparison with the sheet browser open in the pull request](images/pull-request-swipe-light.png)

To start a discussion about the selected sheet or element, choose **Comment**.
The thread records its revision. If the branch moves before you post, choose
the location again or remove the location to post a general comment.

## Check what is ready for approval

The **Checks** badge counts findings. Open the tab to see the revision checked
and the scope of each check. Select a finding with a location to inspect it
in **Changes**. Partial coverage can occur even on the newest revision.
The default clash check covers up to 5,000 affected elements and print proof
covers up to eight changed sheets. The summary explains any skipped work.

When the branch or its destination changes, the preview follows the latest
saved revisions. The banner identifies the pair previously submitted for
approval. The author or owner can choose **Submit current revisions for review**
to update the proposal. Reviewers can then decide on those revisions. The
merge still runs from the source branch under the destination's approval rules.
