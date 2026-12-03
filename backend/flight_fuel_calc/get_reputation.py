
win = False
task_reputation = 0
reputation = 0

def get_reputation(win, reputation):
    if win:
        reputation += task_reputation
    else:
        reputation -= task_reputation