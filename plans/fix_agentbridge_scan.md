# Plan: Fix agentbridge_scan Flow


## Goal

Let <pr> be either (a) the project root of the git repo in which we're running, 
or (b) the cwd if it's not a git repo.

Goal is to create/edit <pr>/.pi/mcp.json such that:
 - It has an MCP configured called "agentbridge" whose port matches
the one in the scan whose Path matches our <pr>
 - That agentbridge mcp config has:
   - directTools: false
   - excludeTools: a list of excluded tools based on parsing the yaml
 file at ~/.pi/agent/agentbridge_tools.yaml and finding those that are
 listed as being excluded. 
 - No other MCPs already listed in the <pr>/.pi/mcp.json are affected

## Current state

Currently, the scan finds all agentbridge MCPs and asks which ones
to activate. THIS HAS PROVEN TOO COMPLEX. 

We are eliminating:
- Finding all agentbridge MCPs on those ports. We only want the one
correspoding to our <pr>
- Asking the use what to activate. There will be no user input after
the tool is invoked.

The goal is now to have
a single mcp found whose path matches the <pr>, find its port,
and set up the file in <pr>/.pi/mcp.json. 



