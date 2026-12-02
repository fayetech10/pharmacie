import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FacturesListComponent } from '../factures/factures-list/factures-list.component';
import { FactureCountService } from '../../core/services/facture-count.service';

@Component({
  selector: 'app-pharmacie-factures',
  standalone: true,
  imports: [CommonModule, FacturesListComponent],
  template: `
    <div class="fade-in">
      <app-factures-list [monthlyView]="true" [showToolbar]="false"></app-factures-list>
    </div>
  `
})
export class PharmacieFacturesComponent implements OnInit {
  private readonly statutsNotifiables = [
    'VALIDEE_SR', 'REJETEE_SR', 'VALIDEE_NC', 'REJETEE_NC', 'PAYEE'
  ];

  constructor(private factureCount: FactureCountService) {}

  ngOnInit(): void {
    this.factureCount.markSeen(this.statutsNotifiables);
  }
}
