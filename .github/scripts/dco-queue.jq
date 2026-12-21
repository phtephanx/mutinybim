# The REST count includes merge commits. Verify the full list before selecting
# the commits subject to DCO. The PR may have changed between API pages.
def nonempty: type == "string" and length > 0;

if $before != $after then
  error("Pull request changed during the sign-off check. Requeue the current revision.")
elif ($before.total | type) != "number" or $before.total < 1 or length != $before.total then
  error("Commit count mismatch. Expected \($before.total) and received \(length). Retry the sign-off check.")
elif any(.[]; (.sha | nonempty | not) or (.parents | type) != "array") or
     (unique_by(.sha) | length) != length then
  error("Incomplete or duplicate commits. Retry the sign-off check.")
elif ($before.head | nonempty | not) or
     (map(.sha) | index($before.head)) == null then
  error("The commit list does not contain the pull request head. Requeue the current revision.")
else
  map(select((.parents | length) < 2))
  | if any(.[]; (.commit.author.email | nonempty | not) or (.commit.message | type) != "string") then
      error("Missing commit author or message. Retry the sign-off check.")
    else . end
end
