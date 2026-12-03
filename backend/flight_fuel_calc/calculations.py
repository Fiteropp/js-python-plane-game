

class task_methods:
    def __init__(self, win_status, task_money, task_reputation, cur_money, cur_reputation, cur_energy, energy_cost):
        self.status = win_status
        self.task_money = task_money
        self.task_reputation = task_reputation
        self.cur_money = cur_money
        self.cur_reputation = cur_reputation
        self.cur_energy = cur_energy
        self.energy_cost = energy_cost

    def money_rep_eward(self):
        self.cur_money += self.task_money
        self.cur_reputation += self.task_reputation

    def money_rep_subtract(self):
        self.cur_money -= self.task_money
        self.cur_reputation -= self.task_reputation

class energy_methods(task_methods):
    def __init__(self, cur_energy, energy_cost):
        self.Super().__init__(cur_energy, energy_cost)

    def consume_energy(self):
        self.cur_energy - self.energy_cost
